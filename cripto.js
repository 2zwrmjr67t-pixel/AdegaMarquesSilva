// Cifra usada pelo app (navegador) e pela coleta (Node). A senha nunca entra no repositório.
// Da senha saem a chave AES-GCM e o nome do canal; só quem a tem cria um registro aceito.
(function () {
  const SAL = "adega-marques-silva/v1", VOLTAS = 310000, MAX_ENVELOPE = 4000;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = (u) => btoa(String.fromCharCode(...u));
  const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  async function derivar(senha) {
    const base = await crypto.subtle.importKey("raw", enc.encode(senha.trim()), "PBKDF2", false, ["deriveBits"]);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name:"PBKDF2", hash:"SHA-256", salt:enc.encode(SAL), iterations:VOLTAS }, base, 384));
    const chave = await crypto.subtle.importKey("raw", bits.slice(0, 32), "AES-GCM", false, ["encrypt", "decrypt"]);
    return { chave, canal:"adega-" + Array.from(bits.slice(32), (b) => b.toString(16).padStart(2, "0")).join("") };
  }

  // Envelope {v, id, n, c}: o id fica à vista (deduplicação) e é autenticado junto com o conteúdo
  async function cifrar(chave, registro) {
    const n = crypto.getRandomValues(new Uint8Array(12));
    const c = await crypto.subtle.encrypt({ name:"AES-GCM", iv:n, additionalData:enc.encode("1|" + registro.id) }, chave, enc.encode(JSON.stringify(registro)));
    const txt = JSON.stringify({ v:1, id:registro.id, n:b64(n), c:b64(new Uint8Array(c)) });
    if (txt.length > MAX_ENVELOPE) throw new Error("Texto longo demais para um envio. Divida em dois.");
    return txt;
  }

  // Devolve o registro, ou null se não foi cifrado com esta senha
  async function decifrar(chave, texto) {
    try {
      const e = JSON.parse(texto);
      if (e.v !== 1 || typeof e.id !== "string") return null;
      const p = await crypto.subtle.decrypt({ name:"AES-GCM", iv:deB64(e.n), additionalData:enc.encode("1|" + e.id) }, chave, deB64(e.c));
      const r = JSON.parse(dec.decode(p));
      return r && r.id === e.id ? r : null;
    } catch (x) { return null; }
  }

  globalThis.AdegaCripto = { derivar, cifrar, decifrar };
})();
