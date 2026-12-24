// Registro pelo app: "Peguei uma garrafa" e ditado. Envia cifrado ao ntfy.sh e à reserva.
// O estoque só muda quando a rotina diária aplica; até lá o registro aparece como pendente.
(function () {
  const NTFY = "https://ntfy.sh", RESERVA = "https://adega-reserva.p6yrz74zjf.workers.dev";
  const FILA_URL = "https://raw.githubusercontent.com/2zwrmjr67t-pixel/AdegaMarquesSilva/main/fila.json";
  const K_SENHA = "adega-envio-senha", K_SAIDA = "adega-envio-saida";
  const ESPERA = 10000, REENVIO = 12 * 3600e3, EXPIRA = 7 * 86400e3;

  const ler = (k, v) => { try { return JSON.parse(localStorage.getItem(k)) ?? v; } catch (e) { return v; } };
  const gravar = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  let saida = ler(K_SAIDA, []), aoMudar = () => {}, chaves = null, enviando = false, aviso = null;
  const salvar = () => { gravar(K_SAIDA, saida); aoMudar(); };
  const novoId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

  async function chavear() {
    const senha = ler(K_SENHA, "");
    if (!senha) return null;
    if (!chaves || chaves.senha !== senha) chaves = { senha, ...(await AdegaCripto.derivar(senha)) };
    return chaves;
  }

  function registrar(reg) {
    const item = { reg:{ id:novoId(), ts:new Date().toISOString(), ...reg }, apos:Date.now() + ESPERA, ntfy:0, reserva:0, estado:"enviar" };
    saida.push(item); salvar();
    setTimeout(enviar, ESPERA + 200);
    return item.reg.id;
  }

  // Antes de sair do aparelho, desfazer só apaga; depois, manda o cancelamento
  function desfazer(id) {
    const i = saida.find((x) => x.reg.id === id);
    if (!i) return;
    if (!i.saiu) saida = saida.filter((x) => x !== i);
    else { i.estado = "cancelando"; saida.push({ reg:{ id:novoId(), ts:new Date().toISOString(), t:"cancelar", ref:id }, apos:0, ntfy:0, reserva:0, estado:"enviar" }); }
    salvar(); enviar();
  }

  async function postar(url, corpo) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 8000);
    try { return (await fetch(url, { method:"POST", body:corpo, signal:c.signal })).ok; }
    catch (e) { return false; }
    finally { clearTimeout(t); }
  }

  async function enviar() {
    if (enviando) return;
    enviando = true;
    try {
      const k = await chavear();
      if (!k) return;
      for (const i of [...saida]) {
        if (Date.now() < i.apos || (i.ntfy && i.reserva) || !saida.includes(i) || ["cancelando", "tarde", "expirado"].includes(i.estado)) continue;
        const corpo = await AdegaCripto.cifrar(k.chave, i.reg);
        i.saiu = true; salvar(); // a partir daqui pode ter chegado, mesmo que a resposta se perca
        const [a, b] = await Promise.all([i.ntfy ? true : postar(`${NTFY}/${k.canal}`, corpo), i.reserva ? true : postar(`${RESERVA}/${k.canal}`, corpo)]);
        if (a && !i.ntfy) i.ntfy = Date.now();
        if (b && !i.reserva) i.reserva = Date.now();
        salvar();
      }
    } finally { enviando = false; }
  }

  // Confere na fila publicada o que já chegou, foi aplicado, cancelado ou precisa de confirmação
  async function conferir() {
    let fila;
    try { const r = await fetch(FILA_URL + "?t=" + Date.now(), { cache:"no-store" }); if (!r.ok) return; fila = (await r.json()).registros; }
    catch (e) { return; }
    const por = new Map(fila.map((r) => [r.id, r])), antes = JSON.stringify(saida);
    let aplicou = false;
    // Cancelamento já recolhido: o alvo que nunca chegou não precisa mais ser esperado
    const cancelados = new Set(saida.filter((i) => i.reg.t === "cancelar" && por.has(i.reg.id)).map((i) => i.reg.ref));
    saida = saida.filter((i) => {
      if (i.estado === "tarde") return true;
      if (cancelados.has(i.reg.id) && !por.has(i.reg.id)) return false;
      const r = por.get(i.reg.id);
      if (r) {
        if (r.estado === "aplicado") {
          if (i.reg.t === "cancelar") return false;
          aplicou = true;
          if (i.estado !== "cancelando") return false;
          i.estado = "tarde"; return true; // pediu para desfazer, mas a rotina já tinha aplicado
        }
        if (r.estado === "cancelado") return false;
        if (i.estado !== "cancelando") { i.estado = r.estado === "confirmar" ? "confirmar" : "recebido"; i.motivo = String(r.motivo || ""); }
        return true;
      }
      // Ainda não está na fila: reenvia antes que o ntfy esqueça; depois de 7 dias, desiste
      const idade = Date.now() - Date.parse(i.reg.ts);
      if (idade > EXPIRA) i.estado = "expirado";
      else if (i.ntfy && Date.now() - i.ntfy > REENVIO) i.ntfy = i.reserva = 0;
      return true;
    });
    if (JSON.stringify(saida) !== antes) salvar();
    return aplicou;
  }

  const lista = () => saida.filter((i) => i.reg.t !== "cancelar");
  // Garrafas já registradas e ainda não aplicadas, por vinho (e por local)
  const pendentes = (vinho, local) => lista().filter((i) => i.reg.t === "peguei" && i.reg.vinho === vinho && (!local || i.reg.local === local) && !["cancelando", "tarde", "expirado"].includes(i.estado))
    .reduce((a, i) => a + i.reg.qtd, 0);

  function rotuloEstado(i) {
    if (i.estado === "cancelando") return "cancelando";
    if (i.estado === "tarde") return "já tinha sido aplicado; dite a correção";
    if (i.estado === "confirmar") return "precisa confirmar" + (i.motivo ? ": " + i.motivo : "") + " · desfaça e registre de novo com o detalhe";
    if (i.estado === "expirado") return "não chegou; registre de novo";
    if (i.estado === "recebido") return "pendente · recebido";
    if (i.ntfy || i.reserva) return "pendente · enviado";
    return "pendente · aguardando envio";
  }

  const dispensar = (id) => { saida = saida.filter((x) => x.reg.id !== id); salvar(); };

  globalThis.AdegaRegistro = {
    iniciar(fn) { aoMudar = fn; enviar(); setInterval(enviar, 30000); window.addEventListener("online", enviar); },
    registrar, desfazer, dispensar, conferir, enviar, lista, pendentes, rotuloEstado,
    senha: () => ler(K_SENHA, ""),
    definirSenha(s) { gravar(K_SENHA, s.trim()); chaves = null; enviar(); },
    canal: async () => (await chavear())?.canal || "",
    gerarSenha() {
      const a = "abcdefghjkmnpqrstuvwxyz23456789";
      return Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => a[b % a.length]).join("").match(/.{5}/g).join("-");
    },
  };
})();
