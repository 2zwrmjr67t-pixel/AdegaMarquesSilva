#!/usr/bin/env node
// Busca os registros do app (ntfy.sh e reserva), decifra, valida e grava em fila.json.
// Não altera o estoque: quem aplica é a rotina diária. Tudo que chega é dado não confiável.
// O log do GitHub Actions é público: nunca imprimir a senha, o nome do canal ou o texto.
const fs = require("fs");
require("../cripto.js");

const NTFY = (process.env.NTFY_URL || "https://ntfy.sh").replace(/\/+$/, "");
const RELAY = (process.env.RELAY_URL || "").replace(/\/+$/, "");
const FILA = process.env.FILA || "fila.json";
const DIA = 86400e3, VALIDADE = 8 * DIA, GUARDAR = 30 * DIA;
const LOCAIS = ["Adega superior", "Adega inferior", "Geladeira", "Cava"];
const ID = /^[A-Za-z0-9_-]{8,40}$/;

// Devolve o registro limpo (só campos conhecidos) ou null
function validar(r, agora) {
  if (!r || !ID.test(String(r.id))) return null;
  const quando = Date.parse(r.ts);
  if (!(quando > agora - VALIDADE && quando < agora + DIA)) return null;
  const base = { id:r.id, t:r.t, ts:new Date(quando).toISOString() };
  if (r.t === "peguei") {
    if (!/^[a-z0-9-]{3,120}$/.test(String(r.vinho)) || !LOCAIS.includes(r.local) || !Number.isInteger(r.qtd) || r.qtd < 1 || r.qtd > 24) return null;
    return { ...base, vinho:r.vinho, local:r.local, qtd:r.qtd };
  }
  if (r.t === "ditado") {
    const texto = typeof r.texto === "string" ? r.texto.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 1000) : "";
    return texto ? { ...base, texto } : null;
  }
  if (r.t === "cancelar") return ID.test(String(r.ref)) ? { ...base, ref:r.ref } : null;
  return null;
}

async function buscar(url) {
  const r = await fetch(url, { headers:{ "User-Agent":"adega-coleta/1.0" }, signal:AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return (await r.text()).split("\n").flatMap((l) => { try { const m = JSON.parse(l); return m.event === "message" ? [m.message] : []; } catch (e) { return []; } });
}

async function main() {
  const senha = (process.env.ADEGA_SENHA || "").trim();
  if (!senha) { console.log("Sem o secret ADEGA_SENHA: nada a coletar."); return 0; }
  if (senha.length < 16) { console.log("ADEGA_SENHA curta demais (mínimo 16)."); return 1; }
  const { chave, canal } = await AdegaCripto.derivar(senha);
  const fila = fs.existsSync(FILA) ? JSON.parse(fs.readFileSync(FILA, "utf8")) : { registros:[] };

  const fontes = [["ntfy", `${NTFY}/${canal}/json?poll=1&since=all`]];
  if (RELAY) fontes.push(["reserva", `${RELAY}/${canal}/json?since=0`]);
  const msgs = [];
  let falhas = 0;
  for (const [nome, url] of fontes) {
    try { msgs.push(...await buscar(url)); }
    catch (e) { falhas++; console.log(`Falha em ${nome}: ${/^HTTP \d+$/.test(e.message) ? e.message : "sem resposta"}`); }
  }

  const agora = Date.now(), vistos = new Set(fila.registros.map((r) => r.id));
  let novos = 0, recusados = 0;
  for (const m of msgs) {
    const r = validar(await AdegaCripto.decifrar(chave, m), agora);
    if (!r) { recusados++; continue; }
    if (vistos.has(r.id)) continue;
    vistos.add(r.id);
    fila.registros.push({ ...r, estado:r.t === "cancelar" ? "aplicado" : "pendente" });
    novos++;
  }

  // Cancelamento vale para o que ainda não foi aplicado, em qualquer ordem de chegada
  const cancelados = new Set(fila.registros.filter((r) => r.t === "cancelar").map((r) => r.ref));
  let mudou = novos > 0;
  for (const r of fila.registros) if (cancelados.has(r.id) && (r.estado === "pendente" || r.estado === "confirmar")) { r.estado = "cancelado"; mudou = true; }

  // Fora da validade um reenvio já é recusado, então os antigos resolvidos podem sair
  const antes = fila.registros.length;
  fila.registros = fila.registros.filter((r) => r.estado === "pendente" || r.estado === "confirmar" || Date.parse(r.ts) > agora - GUARDAR);
  if (fila.registros.length !== antes) mudou = true;

  if (mudou) fs.writeFileSync(FILA, JSON.stringify(fila, null, 1) + "\n");
  console.log(`${novos} registro(s) novo(s), ${recusados} recusado(s)`);
  return falhas === fontes.length ? 1 : 0;
}

main().then((c) => process.exit(c), (e) => { console.log("Erro na coleta:", e.name); process.exit(1); });
