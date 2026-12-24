#!/usr/bin/env node
// Único caminho para mudar o estoque. Uso (na raiz do repositório):
//   node scripts/adega.js pendentes          → o que há para processar ({} = nada)
//   node scripts/adega.js aplicar [ops.json] → aplica, valida e grava (ver CLAUDE.md)
//   node scripts/adega.js conferir           → valida o adega.json atual
//   node scripts/adega.js expurgar           → remove zerados (registro, histórico, fotos)
const fs = require("fs");
const path = require("path");

const RAIZ = process.env.ADEGA_DIR || path.join(__dirname, "..");
const LOCAIS = ["Adega superior", "Adega inferior", "Geladeira", "Cava"];
const TIPOS = ["tinto", "branco", "espumante", "rose", "fortificado"];
const MAX_POR_DITADO = 12;
const arq = (f) => path.join(RAIZ, f);
const ler = (f) => JSON.parse(fs.readFileSync(arq(f), "utf8"));
const clone = (o) => JSON.parse(JSON.stringify(o));
const semAcento = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const hoje = (ts) => new Intl.DateTimeFormat("en-CA", { timeZone:"America/Sao_Paulo" }).format(ts ? new Date(ts) : new Date());
const inteiro = (n) => Number.isInteger(n) && n >= 1 && n <= 24;

const harmon = () => fs.existsSync(arq("harmonizacoes.json")) ? ler("harmonizacoes.json") : { vinculos:[], sugestoes:[] };
const vinculados = () => { const h = harmon(); return [...h.vinculos.map((x) => x.vinho), ...h.sugestoes.flatMap((x) => x.vinhos)]; };

// Vinho que saiu some também das harmonizações
function desvincular(d) {
  if (!fs.existsSync(arq("harmonizacoes.json"))) return;
  const h = harmon(), ids = new Set(d.vinhos.map((w) => w.id));
  h.vinculos = h.vinculos.filter((x) => ids.has(x.vinho));
  h.sugestoes = h.sugestoes.map((x) => ({ ...x, vinhos:x.vinhos.filter((v) => ids.has(v)) })).filter((x) => x.vinhos.length);
  fs.writeFileSync(arq("harmonizacoes.json"), JSON.stringify(h, null, 1) + "\n");
}

class Recusa extends Error {}
const recusar = (m) => { throw new Recusa(m); };

const usados = (d, local) => d.vinhos.reduce((a, w) => a + (w.locais[local] || 0), 0);

function problemas(d) {
  const p = [], ids = new Set();
  for (const w of d.vinhos) {
    if (ids.has(w.id)) p.push(`id repetido: ${w.id}`);
    ids.add(w.id);
    if (!(w.quantidade > 0)) p.push(`zerado ainda no arquivo: ${w.id}`);
    const soma = Object.values(w.locais).reduce((a, n) => a + n, 0);
    if (soma !== w.quantidade) p.push(`locais (${soma}) não batem com a quantidade (${w.quantidade}): ${w.id}`);
    for (const [l, n] of Object.entries(w.locais)) if (!LOCAIS.includes(l) || !(Number.isInteger(n) && n > 0)) p.push(`local inválido em ${w.id}: ${l}`);
    for (const f of [w.foto_frente, w.foto_verso]) if (f && !fs.existsSync(arq(f))) p.push(`foto faltando: ${f}`);
  }
  for (const v of vinculados()) if (!ids.has(v)) p.push(`vínculo de vinho que saiu: ${v}`);
  for (const h of d.historico) if (!ids.has(h.id)) p.push(`histórico de vinho que saiu: ${h.id}`);
  for (const [l, c] of Object.entries(d.locais_capacidade)) if (usados(d, l) > c) p.push(`${l} acima da capacidade: ${usados(d, l)}/${c}`);
  return p;
}

const achar = (d, id) => d.vinhos.find((w) => w.id === id) || recusar("vinho não está no estoque");

// Ditado que cita um rótulo com mais de uma safra precisa dizer o ano
function exigirSafra(d, w, texto) {
  if (texto === null) return;
  const irmaos = d.vinhos.filter((v) => semAcento(v.nome) === semAcento(w.nome) && v.safra !== w.safra);
  if (irmaos.length && !texto.includes(String(w.safra))) recusar(`qual safra: ${[w, ...irmaos].map((v) => v.safra).sort().join(" ou ")}?`);
}

function tirar(w, local, qtd) {
  if (!inteiro(qtd)) recusar("quantidade inválida");
  if (!LOCAIS.includes(local)) recusar("local desconhecido");
  if ((w.locais[local] || 0) < qtd) recusar(`não há ${qtd} em ${local}`);
  w.locais[local] -= qtd;
  if (!w.locais[local]) delete w.locais[local];
}
function por(w, local, qtd) {
  if (!inteiro(qtd)) recusar("quantidade inválida");
  if (!LOCAIS.includes(local)) recusar("local desconhecido");
  w.locais[local] = (w.locais[local] || 0) + qtd;
}

const texto120 = (v) => String(v ?? "").replace(/[<>\u0000-\u001f]/g, "").trim().slice(0, 120);

function cadastrar(d, v) {
  const nome = texto120(v.nome), produtor = texto120(v.produtor), safra = texto120(v.safra) || "NV";
  if (!nome || !produtor || !TIPOS.includes(v.tipo)) recusar("vinho novo precisa de nome, produtor e tipo");
  const id = semAcento(`${nome} ${produtor} ${safra}`).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120);
  if (d.vinhos.some((w) => w.id === id)) recusar("esse vinho já existe: usar entrada");
  const w = { id, nome, produtor, safra, uva:texto120(v.uva), regiao:texto120(v.regiao), pais:texto120(v.pais), tipo:v.tipo, quantidade:0,
    valor:"", comprado_em:texto120(v.comprado_em), harmonizacao:"", nota:"", abv:"", composicao:"", amadurecimento:"",
    fontes:"[Não verificado] cadastrado por ditado", certeza:"nao_verificado", foto_frente:"", foto_verso:"",
    guarda_de:"", guarda_ate:"", guarda_fonte:"", locais:{}, harmonizacao_fonte:"", nivel:["descompromissado", "mesa", "topo"].includes(v.nivel) ? v.nivel : "" };
  d.vinhos.push(w);
  return w;
}

// Aplica um registro inteiro sobre uma cópia: ou entra tudo, ou nada
function aplicarRegistro(estado, reg, ops) {
  const d = clone(estado);
  const texto = reg.t === "ditado" ? reg.texto : null;
  const antes = Object.fromEntries(Object.keys(d.locais_capacidade).map((l) => [l, usados(d, l)]));
  let saidas = 0;
  if (!Array.isArray(ops) || !ops.length || ops.length > 20) recusar("sem operação reconhecida");
  for (const o of ops) {
    if (o.op === "novo") {
      const w = cadastrar(d, o.vinho || {});
      por(w, o.local, o.qtd); w.quantidade += o.qtd;
      continue;
    }
    const w = achar(d, o.vinho);
    exigirSafra(estado, w, texto);
    if (o.op === "baixa") {
      tirar(w, o.local, o.qtd); w.quantidade -= o.qtd; saidas += o.qtd;
      d.historico.push({ id:w.id, data:hoje(reg.ts), nota:`consumida${o.qtd > 1 ? " · " + o.qtd + " garrafas" : ""} (estava: ${o.local})` });
    } else if (o.op === "mover") {
      tirar(w, o.de, o.qtd); por(w, o.para, o.qtd);
    } else if (o.op === "entrada") {
      por(w, o.local, o.qtd); w.quantidade += o.qtd;
    } else recusar("operação desconhecida");
  }
  if (texto !== null && saidas > MAX_POR_DITADO) recusar(`baixa de ${saidas} garrafas de uma vez`);
  for (const [l, c] of Object.entries(d.locais_capacidade)) if (usados(d, l) > c && usados(d, l) > antes[l]) recusar(`${l} ficaria com ${usados(d, l)} de ${c}`);
  return d;
}

// Zerou, saiu: registro, histórico e fotos
let apagar = [];
function expurgar(d) {
  const saem = d.vinhos.filter((w) => w.quantidade <= 0);
  if (!saem.length) return [];
  const ids = new Set(saem.map((w) => w.id));
  d.vinhos = d.vinhos.filter((w) => !ids.has(w.id));
  d.historico = d.historico.filter((h) => !ids.has(h.id));
  const emUso = new Set(d.vinhos.flatMap((w) => [w.foto_frente, w.foto_verso]));
  // As fotos só saem do disco depois que o resultado passa na validação (gravar)
  apagar = saem.flatMap((w) => [w.foto_frente, w.foto_verso]).filter((f) => f && /^fotos\/[a-z0-9-]+\.(jpg|png)$/.test(f) && !emUso.has(f));
  return [...ids];
}

const gravar = (d, fila) => {
  desvincular(d);
  for (const f of apagar) fs.rmSync(arq(f), { force:true });
  fs.writeFileSync(arq("adega.json"), JSON.stringify(d, null, 1));
  if (fila) fs.writeFileSync(arq("fila.json"), JSON.stringify(fila, null, 1) + "\n");
};

function pendentes() {
  const regs = ler("fila.json").registros.filter((r) => r.estado === "pendente");
  const d = ler("adega.json");
  if (!regs.length) return console.log("{}");
  console.log(JSON.stringify({
    registros:regs.map(({ estado, ...r }) => r),
    estoque:d.vinhos.map((w) => ({ id:w.id, nome:w.nome, produtor:w.produtor, safra:w.safra, locais:w.locais })),
    ocupacao:Object.fromEntries(Object.entries(d.locais_capacidade).map(([l, c]) => [l, `${usados(d, l)}/${c}`])),
  }, null, 1));
}

// ops: { "<id do ditado>": { "ops":[…] } | { "confirmar":"motivo curto" } }
function aplicar(arquivoOps) {
  const fila = ler("fila.json");
  const regs = fila.registros.filter((r) => r.estado === "pendente").sort((a, b) => a.ts.localeCompare(b.ts));
  const entrada = arquivoOps ? JSON.parse(fs.readFileSync(arquivoOps, "utf8")) : {};
  const faltam = regs.filter((r) => r.t === "ditado" && !entrada[r.id]).map((r) => r.id);
  if (faltam.length) { console.log("REJEITADO: ditado sem decisão: " + faltam.join(", ")); process.exit(1); }
  if (!regs.length) return console.log("Nada pendente.");

  let d = ler("adega.json");
  const feitos = [], confirmar = [];
  for (const r of regs) {
    try {
      if (r.t === "ditado" && entrada[r.id].confirmar) recusar(texto120(entrada[r.id].confirmar));
      const ops = r.t === "peguei" ? [{ op:"baixa", vinho:r.vinho, local:r.local, qtd:r.qtd }] : entrada[r.id].ops;
      d = aplicarRegistro(d, r, ops);
      r.estado = "aplicado"; delete r.motivo; feitos.push(r.id);
    } catch (e) {
      if (!(e instanceof Recusa)) throw e;
      r.estado = "confirmar"; r.motivo = e.message; confirmar.push(`${r.id}: ${e.message}`);
    }
  }
  const sairam = expurgar(d);
  if (feitos.length) d.atualizado = hoje();
  const erros = problemas(d).filter((e) => !(e.startsWith("vínculo de vinho") && sairam.some((id) => e.endsWith(id))));
  if (erros.length) { console.log("REJEITADO (nada gravado no estoque):\n- " + erros.join("\n- ")); process.exit(1); }
  gravar(d, fila);
  console.log(`Aplicados: ${feitos.length}. Saíram do estoque: ${sairam.join(", ") || "nenhum"}. A confirmar: ${confirmar.join(" | ") || "nenhum"}.`);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "pendentes") pendentes();
else if (cmd === "aplicar") aplicar(arg);
else if (cmd === "conferir") { const e = problemas(ler("adega.json")); console.log(e.length ? e.join("\n") : "Estoque válido."); process.exit(e.length ? 1 : 0); }
else if (cmd === "expurgar") { const d = ler("adega.json"), s = expurgar(d); if (s.length) { d.atualizado = hoje(); gravar(d); } console.log("Saíram: " + (s.join(", ") || "nenhum")); }
else { console.log("Uso: node scripts/adega.js pendentes | aplicar [ops.json] | conferir | expurgar"); process.exit(1); }
