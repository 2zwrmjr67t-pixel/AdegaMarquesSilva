#!/usr/bin/env node
// Instala o canal reserva no Cloudflare: KV "adega-fila" + Worker "adega-reserva".
// Só mexe nesses dois nomes. Pode rodar de novo (atualiza o Worker e reaproveita o KV).
// O log é público: nunca imprimir o token, a senha ou o nome do canal.
const fs = require("fs");
const path = require("path");
require("../cripto.js");

const API = process.env.CF_API || "https://api.cloudflare.com/client/v4";
const NOME = "adega-reserva", KV = "adega-fila", ORIGEM = "https://2zwrmjr67t-pixel.github.io";
const ESPERADO = "p6yrz74zjf"; // subdomínio workers.dev que o app já usa

async function cf(metodo, rota, corpo) {
  const json = corpo !== undefined && !(corpo instanceof FormData);
  const r = await fetch(API + rota, {
    method: metodo,
    headers: { Authorization:"Bearer " + process.env.CLOUDFLARE_API_TOKEN, ...(json ? { "Content-Type":"application/json" } : {}) },
    body: json ? JSON.stringify(corpo) : corpo,
    signal: AbortSignal.timeout(60000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.success) throw new Error(`${metodo} ${rota.replace(/accounts\/[^/]+/, "accounts/…")}: HTTP ${r.status} ${(d.errors || []).map((e) => e.message).join("; ")}`);
  return d.result;
}

async function main() {
  const senha = (process.env.ADEGA_SENHA || "").trim();
  if (!process.env.CLOUDFLARE_API_TOKEN) throw new Error("Falta o secret CLOUDFLARE_API_TOKEN.");
  if (senha.length < 16) throw new Error("Falta o secret ADEGA_SENHA (mínimo 16 caracteres).");
  const { canal } = await AdegaCripto.derivar(senha);

  let conta = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!conta) {
    const contas = await cf("GET", "/accounts");
    if (contas.length !== 1) throw new Error(`O token enxerga ${contas.length} contas. Crie a variável CLOUDFLARE_ACCOUNT_ID.`);
    conta = contas[0].id;
  }
  const base = `/accounts/${conta}`;

  const lista = await cf("GET", `${base}/storage/kv/namespaces?per_page=100`);
  const kv = lista.find((n) => n.title === KV) || await cf("POST", `${base}/storage/kv/namespaces`, { title:KV });
  console.log("KV pronto.");

  const form = new FormData();
  form.set("metadata", new Blob([JSON.stringify({
    main_module:"worker.js", compatibility_date:"2026-12-01",
    bindings:[
      { type:"kv_namespace", name:"FILA", namespace_id:kv.id },
      { type:"secret_text", name:"TOPICS", text:canal },
      { type:"plain_text", name:"ORIGIN", text:ORIGEM },
    ],
  })], { type:"application/json" }));
  form.set("worker.js", new Blob([fs.readFileSync(path.join(__dirname, "../relay/worker.js"))], { type:"application/javascript+module" }), "worker.js");
  await cf("PUT", `${base}/workers/scripts/${NOME}`, form);
  await cf("POST", `${base}/workers/scripts/${NOME}/subdomain`, { enabled:true });
  console.log("Worker publicado.");

  const { subdomain } = await cf("GET", `${base}/workers/subdomain`);
  const url = `https://${NOME}.${subdomain}.workers.dev`;
  if (subdomain !== ESPERADO) console.log(`ATENÇÃO: o endereço é ${url}, diferente do que o app usa. Peça ao Claude para ajustar.`);

  const teste = process.env.CF_WORKER_URL || url;
  for (let i = 0; i < 12; i++) {
    try { if ((await fetch(`${teste}/${canal}`, { signal:AbortSignal.timeout(10000) })).ok) { console.log("Teste ok: a reserva responde em " + url); return; } }
    catch (e) { /* o endereço novo demora a propagar */ }
    await new Promise((r) => setTimeout(r, Number(process.env.ESPERA_MS || 10000)));
  }
  throw new Error("Worker publicado, mas ainda não respondeu. Rode de novo em alguns minutos.");
}

main().catch((e) => { console.log("Erro:", e.name === "Error" ? e.message : e.name); process.exit(1); });
