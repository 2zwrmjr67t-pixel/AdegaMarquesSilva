#!/usr/bin/env node
// Teste do aplicador sobre um estoque fictício, numa pasta temporária. Não toca no estoque real.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execFileSync } = require("child_process");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adega-"));
fs.mkdirSync(path.join(dir, "fotos"));
const vinho = (id, nome, safra, locais) => ({ id, nome, produtor:"P", safra, tipo:"tinto", quantidade:Object.values(locais).reduce((a, n) => a + n, 0), locais, foto_frente:`fotos/${id}.jpg`, foto_verso:"" });
const base = () => ({ atualizado:"2026-01-01", locais_capacidade:{ "Adega superior":8, "Adega inferior":16 }, historico:[{ id:"unico-2020", data:"2026-01-01" }],
  vinhos:[vinho("sapo-2022", "Sapo", "2022", { "Adega inferior":1 }), vinho("sapo-2024", "Sapo", "2024", { Cava:2 }), vinho("unico-2020", "Único", "2020", { "Adega superior":1 }), vinho("cheio-2021", "Cheio", "2021", { "Adega superior":7, Cava:3 })] });
const ler = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
const rodar = (...a) => { try { return execFileSync("node", [path.join(__dirname, "adega.js"), ...a], { env:{ ...process.env, ADEGA_DIR:dir }, encoding:"utf8" }); } catch (e) { return e.stdout; } };
let n = 0;
function preparar(registros) {
  const d = base();
  d.vinhos.forEach((w) => fs.writeFileSync(path.join(dir, w.foto_frente), "x"));
  fs.writeFileSync(path.join(dir, "adega.json"), JSON.stringify(d, null, 1));
  fs.writeFileSync(path.join(dir, "harmonizacoes.json"), JSON.stringify({ vinculos:[{ vinho:"unico-2020", receita:"costela", porque:"x" }, { vinho:"sapo-2022", receita:"costela", porque:"x" }], sugestoes:[{ prato:"y", vinhos:["unico-2020"] }] }));
  fs.writeFileSync(path.join(dir, "fila.json"), JSON.stringify({ registros:registros.map((r, i) => ({ id:"r" + i, ts:`2026-02-01T1${i}:00:00Z`, estado:"pendente", ...r })) }));
}
function aplicar(ops) { const f = path.join(dir, "ops.json"); fs.writeFileSync(f, JSON.stringify(ops)); return rodar("aplicar", f); }
const estados = () => ler("fila.json").registros.map((r) => r.estado);
const teste = (nome, fn) => { fn(); n++; console.log("ok", nome); };

teste("sem pendentes não muda nada", () => { preparar([]); const a = fs.readFileSync(path.join(dir, "adega.json"), "utf8"); assert.strictEqual(rodar("pendentes").trim(), "{}"); rodar("aplicar"); assert.strictEqual(fs.readFileSync(path.join(dir, "adega.json"), "utf8"), a); });
teste("zerou, saiu: registro, histórico e foto", () => { preparar([{ t:"peguei", vinho:"unico-2020", local:"Adega superior", qtd:1 }]); rodar("aplicar"); const d = ler("adega.json"); assert(!d.vinhos.some((w) => w.id === "unico-2020")); assert(!d.historico.length); assert(!fs.existsSync(path.join(dir, "fotos/unico-2020.jpg"))); assert.deepStrictEqual(estados(), ["aplicado"]); });
teste("duas safras sem ano fica para confirmar", () => { preparar([{ t:"ditado", texto:"peguei um sapo" }]); aplicar({ r0:{ ops:[{ op:"baixa", vinho:"sapo-2024", local:"Cava", qtd:1 }] } }); assert.deepStrictEqual(estados(), ["confirmar"]); assert.strictEqual(ler("adega.json").vinhos.find((w) => w.id === "sapo-2024").quantidade, 2); });
teste("com o ano, aplica", () => { preparar([{ t:"ditado", texto:"peguei um sapo 2024" }]); aplicar({ r0:{ ops:[{ op:"baixa", vinho:"sapo-2024", local:"Cava", qtd:1 }] } }); assert.deepStrictEqual(estados(), ["aplicado"]); });
teste("não estoura a adega", () => { preparar([{ t:"ditado", texto:"sobe os três do cheio" }]); aplicar({ r0:{ ops:[{ op:"mover", vinho:"cheio-2021", de:"Cava", para:"Adega superior", qtd:3 }] } }); assert.deepStrictEqual(estados(), ["confirmar"]); });
teste("registro entra inteiro ou não entra", () => { preparar([{ t:"ditado", texto:"duas coisas" }]); aplicar({ r0:{ ops:[{ op:"baixa", vinho:"unico-2020", local:"Adega superior", qtd:1 }, { op:"baixa", vinho:"cheio-2021", local:"Geladeira", qtd:1 }] } }); assert.strictEqual(ler("adega.json").vinhos.length, 4); assert(fs.existsSync(path.join(dir, "fotos/unico-2020.jpg"))); });
teste("vinho novo entra como não verificado", () => { preparar([{ t:"ditado", texto:"comprei" }]); aplicar({ r0:{ ops:[{ op:"novo", vinho:{ nome:"Novo", produtor:"Casa", safra:"2025", tipo:"branco" }, local:"Cava", qtd:2 }] } }); const w = ler("adega.json").vinhos.find((v) => v.id === "novo-casa-2025"); assert.strictEqual(w.quantidade, 2); assert.strictEqual(w.certeza, "nao_verificado"); });
teste("ditado sem decisão é rejeitado", () => { preparar([{ t:"ditado", texto:"x" }]); assert(rodar("aplicar").startsWith("REJEITADO")); assert.deepStrictEqual(estados(), ["pendente"]); });
teste("baixa em massa por ditado fica para confirmar", () => { preparar([{ t:"ditado", texto:"apague tudo 2021" }]); aplicar({ r0:{ ops:[{ op:"baixa", vinho:"cheio-2021", local:"Adega superior", qtd:7 }, { op:"baixa", vinho:"cheio-2021", local:"Cava", qtd:3 }, { op:"entrada", vinho:"cheio-2021", local:"Cava", qtd:5 }, { op:"baixa", vinho:"cheio-2021", local:"Cava", qtd:5 }] } }); assert.deepStrictEqual(estados(), ["confirmar"]); });
teste("zerou: some das harmonizações", () => { preparar([{ t:"peguei", vinho:"unico-2020", local:"Adega superior", qtd:1 }]); rodar("aplicar"); const h = ler("harmonizacoes.json"); assert.deepStrictEqual(h.vinculos.map((x) => x.vinho), ["sapo-2022"]); assert.deepStrictEqual(h.sugestoes, []); assert(!rodar("conferir").includes("vínculo")); });
// Organismo vivo: vinho novo, receita nova ou alterada, proposta e aprovação
const receitas = (extra) => { const f = path.join(dir, "receitas.js"); fs.writeFileSync(f, "const R=" + JSON.stringify([{ id:"costela", titulo:"Costela", cat:"parrilla", desc:"d", etapas:[{ ing:[["Costela", "1"]] }] }, ...extra])); return f; };
const propor = (f, p) => { const a = path.join(dir, "proposta.json"); fs.writeFileSync(a, JSON.stringify(p)); return rodar("propor", f, a); };
const links = () => ler("harmonizacoes.json").vinculos.map((x) => x.vinho + ">" + x.receita);
teste("vinho novo e receita nova são detectados, e só valem depois de aprovados", () => {
  preparar([]); const f = receitas([]);
  const n1 = JSON.parse(rodar("novidades", f)); assert.deepStrictEqual(n1.vinhos_novos.map((w) => w.id), ["sapo-2024", "cheio-2021"]); assert.strictEqual(n1.receitas[0].situacao, "nova");
  propor(f, { vinculos:[{ vinho:"sapo-2024", receita:"costela", porque:"gordura" }], sem_vinculo:["cheio-2021"] });
  assert.strictEqual(rodar("novidades", f).trim(), "{}"); assert(!links().includes("sapo-2024>costela"));
  rodar("aprovar"); assert(links().includes("sapo-2024>costela")); assert.strictEqual(rodar("novidades", f).trim(), "{}");
});
teste("receita alterada volta a ser avaliada", () => { const f = receitas([]); fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace('"desc":"d"', '"desc":"outra"')); assert.strictEqual(JSON.parse(rodar("novidades", f)).receitas[0].situacao, "alterada"); });
teste("proposta com id inventado é rejeitada", () => { assert(propor(receitas([]), { vinculos:[{ vinho:"nao-existe", receita:"costela", porque:"x" }] }).startsWith("REJEITADO")); });
teste("zerado sai também da proposta", () => { preparar([{ t:"peguei", vinho:"unico-2020", local:"Adega superior", qtd:1 }]); const h = ler("harmonizacoes.json"); h.propostas = { vinculos:[{ vinho:"unico-2020", receita:"costela", porque:"x" }], sugestoes:[], sem_vinculo:["unico-2020"], receitas:{} }; fs.writeFileSync(path.join(dir, "harmonizacoes.json"), JSON.stringify(h)); rodar("aplicar"); assert.deepStrictEqual(ler("harmonizacoes.json").propostas.vinculos, []); assert.deepStrictEqual(ler("harmonizacoes.json").propostas.sem_vinculo, []); });
fs.rmSync(dir, { recursive:true, force:true });
console.log(n + " testes passaram");
