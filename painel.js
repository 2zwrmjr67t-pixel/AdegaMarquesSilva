// Telas do registro (folha inferior): pegar garrafa, ditar ajuste, configurar envio e lista de pendentes.
(function () {
  const R = AdegaRegistro;
  let folha = null, avisoEl = null, avisoT = null;

  function abrir(html) {
    if (!folha) { folha = document.createElement("dialog"); folha.className = "folha"; document.body.appendChild(folha); }
    folha.innerHTML = `<form method="dialog"><button class="fechar" aria-label="Fechar">×</button></form>${html}`;
    if (!folha.open) folha.showModal();
    return folha;
  }
  const fechar = () => folha && folha.close();

  function toast(txt, id) {
    if (!avisoEl) { avisoEl = document.createElement("div"); avisoEl.className = "aviso"; avisoEl.setAttribute("role", "status"); document.body.appendChild(avisoEl); }
    (folha && folha.open ? folha : document.body).appendChild(avisoEl); // a janela aberta cobre o resto da página
    avisoEl.innerHTML = `<span>${esc(txt)}</span>${id ? '<button class="bt-s">Desfazer</button>' : ""}`;
    avisoEl.hidden = false; clearTimeout(avisoT);
    avisoT = setTimeout(() => { avisoEl.hidden = true; }, 9000);
    if (id) avisoEl.querySelector("button").onclick = () => { R.desfazer(id); toast("Desfeito."); };
  }

  const nomeVinho = (id) => { const w = D.vinhos.find((v) => v.id === id); return w ? `${w.nome} ${safraCurta(w)}` : id; };

  function pegar(vinhoId) {
    if (!R.senha()) return configurar();
    const sobra = (w) => Object.entries(w.locais || {}).map(([l, n]) => [l, Number(n) - R.pendentes(w.id, l)]).filter(([, n]) => n > 0);
    const vinhos = emEstoque().filter((w) => sobra(w).length).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    if (!vinhos.length) return toast("Nada disponível para registrar.");
    const f = abrir(`<h2>Peguei uma garrafa</h2>
      <label>Vinho<select id="p-vinho"><option value="">Escolha…</option>${vinhos.map((w) => `<option value="${esc(w.id)}" ${w.id === vinhoId ? "selected" : ""}>${esc(w.nome)} · ${esc(safraCurta(w))}</option>`).join("")}</select></label>
      <label>De onde<select id="p-local"></select></label>
      <label>Quantas<select id="p-qtd"></select></label>
      <button class="bt" id="p-ok" type="button">Registrar</button>`);
    const sel = (id) => f.querySelector(id);
    const qtds = () => { const o = sel("#p-local").selectedOptions[0], max = o ? Number(o.dataset.n) : 0; sel("#p-qtd").innerHTML = Array.from({ length:max }, (_, i) => `<option>${i + 1}</option>`).join(""); sel("#p-ok").disabled = !max; };
    const locais = () => {
      const w = vinhos.find((v) => v.id === sel("#p-vinho").value), l = w ? sobra(w) : [];
      sel("#p-local").innerHTML = (l.length > 1 ? '<option value="" data-n="0">Escolha…</option>' : "") + l.map(([k, n]) => `<option value="${esc(k)}" data-n="${n}">${esc(k)} (${n})</option>`).join("");
      qtds();
    };
    sel("#p-vinho").onchange = locais; sel("#p-local").onchange = qtds; locais();
    sel("#p-ok").onclick = () => {
      const vinho = sel("#p-vinho").value, local = sel("#p-local").value, n = Number(sel("#p-qtd").value);
      if (!vinho || !local || !n) return;
      const id = R.registrar({ t:"peguei", vinho, local, qtd:n });
      fechar(); toast(`${n} × ${nomeVinho(vinho)}: pendente`, id);
    };
  }

  function ditar() {
    if (!R.senha()) return configurar();
    const f = abrir(`<h2>Ditar ajuste</h2>
      <p class="mt">Compra, troca de lugar ou correção. Toque no microfone do teclado para falar. O texto fica público no repositório.</p>
      <textarea id="d-txt" rows="5" maxlength="1000" placeholder="Passei duas D.V. Catena da cava para a geladeira"></textarea>
      <button class="bt" id="d-ok" type="button">Registrar</button>`);
    f.querySelector("#d-ok").onclick = () => {
      const texto = f.querySelector("#d-txt").value.trim();
      if (!texto) return;
      const id = R.registrar({ t:"ditado", texto });
      fechar(); toast("Ajuste registrado: pendente", id);
    };
  }

  async function configurar() {
    const f = abrir(`<h2>Configurar envio</h2>
      <p class="mt">A senha fica só neste aparelho e no GitHub (secret ADEGA_SENHA). Mínimo de 16 caracteres. Faça isso no app da tela de início, que guarda os dados separados do Safari.</p>
      <label>Senha<input id="c-senha" type="text" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" value="${esc(R.senha())}" /></label>
      <div class="par"><button class="bt-s" id="c-gerar" type="button">Gerar senha</button><button class="bt-s" id="c-copiar" type="button">Copiar senha</button></div>
      <button class="bt" id="c-ok" type="button">Salvar</button>
      <div id="c-canal"></div>`);
    const campo = f.querySelector("#c-senha");
    const mostrarCanal = async () => {
      const c = await R.canal();
      f.querySelector("#c-canal").innerHTML = c ? `<p class="mt">Nome do canal (vai em TOPICS, no Cloudflare):<br><code>${esc(c)}</code></p><button class="bt-s" id="c-copiar-canal" type="button">Copiar nome do canal</button>` : "";
      const b = f.querySelector("#c-copiar-canal"); if (b) b.onclick = () => copiar(c);
    };
    const copiar = (t) => navigator.clipboard.writeText(t).then(() => toast("Copiado."), () => toast("Não foi possível copiar."));
    f.querySelector("#c-gerar").onclick = () => { if (!campo.value || confirm("Trocar a senha atual? Será preciso atualizar o GitHub e o Cloudflare.")) campo.value = R.gerarSenha(); };
    f.querySelector("#c-copiar").onclick = () => copiar(campo.value.trim());
    f.querySelector("#c-ok").onclick = () => {
      if (campo.value.trim().length < 16) return toast("A senha precisa de 16 caracteres ou mais.");
      R.definirSenha(campo.value); mostrarCanal(); toast("Senha salva neste aparelho.");
    };
    mostrarCanal();
  }

  function htmlPendentes() {
    const l = R.lista();
    if (!l.length) return "";
    return `<div class="h">Pendentes</div>${l.map((i) => `<div class="pend"><div><div>${i.reg.t === "peguei" ? `Peguei ${i.reg.qtd} × ${esc(nomeVinho(i.reg.vinho))} <span class="mt">· ${esc(i.reg.local)}</span>` : `“${esc(i.reg.texto)}”`}</div>
      <div class="mt">${esc(R.rotuloEstado(i))}</div></div>
      ${i.estado === "cancelando" ? "" : `<button class="bt-s" data-desfazer="${esc(i.reg.id)}">${i.estado === "tarde" || i.estado === "expirado" ? "Ok" : "Desfazer"}</button>`}</div>`).join("")}
      <p class="note">O estoque muda na rotina das 23h. Para cancelar algo já enviado, desfaça antes das 22h.</p>`;
  }

  globalThis.AdegaPainel = { pegar, ditar, configurar, htmlPendentes };
})();
