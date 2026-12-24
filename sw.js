// Funcionamento sem internet da Adega.
// Página e estoque: rede primeiro; sem rede (ou lenta demais), a cópia guardada, marcada
// com x-adega-cache para a tela avisar de quando é o estoque.
const PREFIXO = "adega-", CACHE = PREFIXO + "v1", ESPERA = 3000;
const BASE = new URL("./", self.location).href;
const CODIGO = ["cripto.js", "registro.js", "painel.js"];
const PAGINA = BASE + "index.html", ESTOQUE = BASE + "adega.json";
const VINCULOS = BASE + "harmonizacoes.json", RECEITAS = new URL("../PobreMaria/receitas.js", BASE).href;

self.addEventListener("install", (e) => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await c.addAll([PAGINA, ESTOQUE, ...CODIGO.map((f) => BASE + f), BASE + "apple-touch-icon.png"].map((u) => new Request(u, { cache:"no-cache" })));
  await self.skipWaiting();
})()));

self.addEventListener("activate", (e) => e.waitUntil((async () => {
  // O domínio é dividido com outros projetos: só apaga caches deste app
  for (const k of await caches.keys()) if (k.startsWith(PREFIXO) && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

// A página manda a lista de fotos do estoque: guarda as que faltam e apaga as de vinho que saiu
self.addEventListener("message", (e) => {
  if (!e.data || e.data.tipo !== "fotos") return;
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const lista = new Set(e.data.lista.map((f) => new URL(f, BASE).href));
    for (const r of await c.keys()) if (r.url.startsWith(BASE + "fotos/") && !lista.has(r.url)) await c.delete(r);
    for (const u of lista) {
      if (!u.startsWith(BASE + "fotos/") || await c.match(u)) continue;
      try { const r = await fetch(u); if (r.ok) await c.put(u, r); } catch (x) { return; } // continua na próxima abertura
    }
  })());
});

async function redePrimeiro(e, chave) {
  const c = await caches.open(CACHE);
  const rede = fetch(chave, { cache:"no-store" }).then(async (r) => { if (r.ok) await c.put(chave, r.clone()); return r; });
  e.waitUntil(rede.catch(() => {}));
  const guardada = await c.match(chave);
  if (!guardada) return rede;
  const r = await Promise.race([rede.catch(() => null), new Promise((ok) => setTimeout(() => ok(null), ESPERA))]);
  if (r && r.ok) return r;
  const h = new Headers(guardada.headers); h.set("x-adega-cache", "1");
  return new Response(guardada.body, { status:200, headers:h });
}

// Mostra a guardada na hora; "confere" busca em segundo plano uma foto trocada
async function guardadaPrimeiro(e, confere) {
  const c = await caches.open(CACHE), g = await c.match(e.request.url);
  const rede = () => fetch(e.request).then(async (r) => { if (r.ok || r.type === "opaque") await c.put(e.request.url, r.clone()); return r; });
  if (!g) return rede();
  if (confere) e.waitUntil(rede().catch(() => {}));
  return g;
}

self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (u.href === VINCULOS || u.href === RECEITAS) return e.respondWith(redePrimeiro(e, u.href));
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) return e.respondWith(guardadaPrimeiro(e, false));
  if (!u.href.startsWith(BASE)) return;
  const cam = (u.origin + u.pathname).slice(BASE.length);
  if (cam === "" || cam === "index.html") return e.respondWith(redePrimeiro(e, PAGINA));
  if (CODIGO.includes(cam)) return e.respondWith(redePrimeiro(e, BASE + cam));
  if (cam === "adega.json") return e.respondWith(redePrimeiro(e, ESTOQUE));
  if (/^fotos\//.test(cam)) return e.respondWith(guardadaPrimeiro(e, true));
  if (cam === "apple-touch-icon.png") return e.respondWith(guardadaPrimeiro(e, true));
});
