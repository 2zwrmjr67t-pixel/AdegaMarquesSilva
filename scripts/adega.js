#!/usr/bin/env node
// Único caminho para mudar o estoque. Uso (na raiz do repositório):
//   node scripts/adega.js pendentes          → o que há para processar ({} = nada)
//   node scripts/adega.js aplicar [ops.json] → aplica, valida e grava (ver CLAUDE.md)
//   node scripts/adega.js conferir           → valida o adega.json atual
//   node scripts/adega.js novidades <receitas.js> → vinho ou receita ainda sem harmonização ({} = nada)
//   node scripts/adega.js propor <receitas.js> <proposta.json> → guarda a proposta (os apps não mostram)
//   node scripts/adega.js aprovar            → o usuário aprovou: a proposta passa a valer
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
const todos = (h) => [...h.vinculos, ...((h.propostas || {}).vinculos || [])];
const pratos = (h) => [...h.sugestoes, ...((h.propostas || {}).sugestoes || [])];
const vinculados = () => { const h = harmon(); return [...todos(h).map((x) => x.vinho), ...pratos(h).flatMap((x) => x.vinhos), ...(h.sem_vinculo || []), ...((h.propostas || {}).sem_vinculo || [])]; };
const gravarHarmon = (h) => fs.writeFileSync(arq("harmonizacoes.json"), JSON.stringify(h, null, 1) + "\n");

// Vinho que saiu some também das harmonizações
function desvincular(d) {
  if (!fs.existsSync(arq("harmonizacoes.json"))) return;
  const h = harmon(), ids = new Set(d.vinhos.map((w) => w.id));
  for (const b of [h, h.propostas].filter(Boolean)) {
    b.vinculos = (b.vinculos || []).filter((x) => ids.has(x.vinho));
    b.sugestoes = (b.sugestoes || []).map((x) => ({ ...x, vinhos:x.vinhos.filter((v) => ids.has(v)) })).filter((x) => x.vinhos.length);
    if (b.sem_vinculo) b.sem_vinculo = b.sem_vinculo.filter((v) => ids.has(v));
  }
  gravarHarmon(h);
}

// Só o que muda a harmonização: nome, categoria, descrição e ingredientes
function receitasDe(arquivo) {
  const R = require("vm").runInNewContext(fs.readFileSync(arquivo, "utf8") + ";R", {}, { timeout:1000 });
  return R.map((r) => {
    const base = { id:String(r.id), titulo:String(r.titulo), cat:String(r.cat), desc:String(r.desc), ingredientes:r.etapas.flatMap((e) => (e.ing || []).map((i) => String(i[0]))) };
    return { ...base, marca:require("crypto").createHash("sha256").update(JSON.stringify(base)).digest("hex").slice(0, 12) };
  });
}

function novidades(arquivo) {
  const d = ler("adega.json"), h = harmon(), p = h.propostas || {}, vistas = { ...h.receitas_vistas, ...p.receitas };
  const conhecidos = new Set(vinculados());
  const vinhos = d.vinhos.filter((w) => !conhecidos.has(w.id));
  const receitas = receitasDe(arquivo).filter((r) => vistas[r.id] !== r.marca);
  if (!vinhos.length && !receitas.length) return console.log("{}");
  const ficha = (w) => ({ id:w.id, nome:w.nome, safra:w.safra, tipo:w.tipo, uva:w.uva, abv:w.abv, amadurecimento:w.amadurecimento, harmonizacao:w.harmonizacao });
  console.log(JSON.stringify({
    vinhos_novos:vinhos.map(ficha),
    receitas:receitas.map(({ marca, ...r }) => ({ ...r, situacao:r.id in vistas ? "alterada" : "nova", vinculos_atuais:h.vinculos.filter((x) => x.receita === r.id).map((x) => x.vinho) })),
    todas_as_receitas:receitasDe(arquivo).map((r) => `${r.id}: ${r.titulo} (${r.cat})`),
    estoque:d.vinhos.map(ficha),
  }, null, 1));
}

// proposta: { "vinculos":[{vinho,receita,porque}], "sugestoes":[{prato,vinhos}], "sem_vinculo":[id] }
function propor(arquivo, proposta) {
  const d = ler("adega.json"), h = harmon(), n = JSON.parse(fs.readFileSync(proposta, "utf8"));
  const vinhos = new Set(d.vinhos.map((w) => w.id)), receitas = receitasDe(arquivo);
  const ids = new Set(receitas.map((r) => r.id));
  const vinculos = (n.vinculos || []).map((x) => ({ vinho:x.vinho, receita:x.receita, porque:texto120(x.porque) }));
  const sugestoes = (n.sugestoes || []).map((x) => ({ prato:texto120(x.prato), vinhos:x.vinhos || [] }));
  const sem = n.sem_vinculo || [];
  const citados = [...vinculos.map((x) => x.vinho), ...sugestoes.flatMap((x) => x.vinhos), ...sem];
  const erro = citados.find((v) => !vinhos.has(v)) || vinculos.find((x) => !ids.has(x.receita) || !x.porque)?.receita;
  if (erro) { console.log("REJEITADO: id desconhecido ou sem justificativa: " + erro); process.exit(1); }
  const p = h.propostas || { vinculos:[], sugestoes:[], sem_vinculo:[], receitas:{} };
  p.vinculos.push(...vinculos); p.sugestoes.push(...sugestoes); p.sem_vinculo.push(...sem);
  for (const r of receitas) if ((h.receitas_vistas || {})[r.id] !== r.marca) p.receitas[r.id] = r.marca;
  h.propostas = p; gravarHarmon(h);
  const faltam = d.vinhos.filter((w) => !vinculados().includes(w.id)).map((w) => w.id);
  console.log(`Proposta guardada: ${vinculos.length} vínculo(s), ${sugestoes.length} prato(s) sugerido(s). Sem decisão: ${faltam.join(", ") || "nenhum vinho"}.`);
}

function aprovar() {
  const h = harmon(), p = h.propostas;
  if (!p) return console.log("Não há proposta.");
  for (const v of p.vinculos) h.vinculos = [...h.vinculos.filter((x) => !(x.vinho === v.vinho && x.receita === v.receita)), v];
  for (const s of p.sugestoes) {
    const ja = h.sugestoes.find((x) => x.prato === s.prato);
    if (ja) ja.vinhos = [...new Set([...ja.vinhos, ...s.vinhos])]; else h.sugestoes.push(s);
  }
  h.sem_vinculo = [...new Set([...(h.sem_vinculo || []), ...p.sem_vinculo])];
  h.receitas_vistas = { ...h.receitas_vistas, ...p.receitas };
  delete h.propostas; gravarHarmon(h);
  console.log("Proposta aprovada.");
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
else if (cmd === "novidades") novidades(arg);
else if (cmd === "propor") propor(arg, process.argv[4]);
else if (cmd === "aprovar") aprovar();
else if (cmd === "conferir") { const e = problemas(ler("adega.json")); console.log(e.length ? e.join("\n") : "Estoque válido."); process.exit(e.length ? 1 : 0); }
else if (cmd === "expurgar") { const d = ler("adega.json"), s = expurgar(d); if (s.length) { d.atualizado = hoje(); gravar(d); } console.log("Saíram: " + (s.join(", ") || "nenhum")); }
else { console.log("Uso: node scripts/adega.js pendentes | aplicar [ops.json] | novidades <receitas.js> | propor <receitas.js> <proposta.json> | aprovar | conferir | expurgar"); process.exit(1); }
