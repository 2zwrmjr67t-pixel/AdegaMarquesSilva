# Canal reserva da Adega (Cloudflare Worker)

Uma vez. Não usar o Worker nem o KV do Treino.

## Pelo GitHub (recomendado)
1. Secret `ADEGA_SENHA` já criado (a senha do app).
2. dash.cloudflare.com → perfil → API Tokens → Create Token → modelo **Edit Cloudflare Workers** → validade curta → criar e copiar.
3. GitHub → Settings → Secrets and variables → Actions → secret `CLOUDFLARE_API_TOKEN`.
4. Actions → **Instalar canal reserva** → Run workflow. O log deve terminar em "Teste ok".
5. Apagar o token no Cloudflare e o secret no GitHub: ele só serve para instalar.

## À mão (alternativa)

1. dash.cloudflare.com → Workers & Pages → Create → Worker → nome **`adega-reserva`** → Deploy → Edit code: colar `worker.js` → Deploy.
2. Storage & Databases → KV → Create namespace **`adega-fila`**.
3. No Worker → Settings → Bindings → Add → KV namespace: variável `FILA`, namespace `adega-fila`.
4. Settings → Variables and Secrets:
   - `TOPICS` (texto) = o nome do canal, copiado no app em **Configurar envio**
   - `ORIGIN` (texto) = `https://2zwrmjr67t-pixel.github.io`
5. Não criar `READ_KEY`: o conteúdo já vai cifrado.

O app e a coleta já apontam para `https://adega-reserva.p6yrz74zjf.workers.dev` (mesma conta do Treino).
Se o endereço for outro, ajustar `RESERVA` em `registro.js` e criar a variável `RELAY_URL` no GitHub.
