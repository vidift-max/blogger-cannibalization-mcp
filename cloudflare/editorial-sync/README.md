# Cloudflare Editorial Catalog Sync

Worker pequeno e independente para acionar a sincronização diária multiusuário de todos os blogs conectados de cada conta, respeitando os limites do plano.

## Responsabilidade

- Executa diariamente às 08:17 UTC (05:17 no horário de Brasília).
- A aplicação principal processa até cinco blogs conectados elegíveis por execução, priorizando os catálogos sincronizados há mais tempo. Cada blog é sincronizado somente dentro do user_id proprietário.
- Os limites de plano e a propriedade de cada blog são verificados no servidor. O Blogger ativo continua sendo o destino padrão para criação e escrita, mas não restringe o monitoramento nem a análise editorial. O Worker não escolhe nem recebe IDs de blogs de clientes.
- Envia um único POST autenticado para `/internal/editorial-sync` da aplicação Blogger SEO Intelligence.
- Usa o token já existente no ambiente da aplicação; o valor é cadastrado como Secret no Cloudflare.
- Não acessa diretamente o Neon, não altera o banco por conta própria e não publica nem modifica posts ou páginas no Blogger.
- Não substitui a aplicação principal do Render.
- Não cria D1, KV, R2, filas ou banco novo.

A rota de destino exige o Bearer token configurado como `MCP_EDITORIAL_TOKEN` no Render. O valor deve ser cadastrado no Cloudflare como Secret `EDITORIAL_SYNC_TOKEN`. Nunca colocar o valor em arquivos Git ou no chat.

## Configuração Cloudflare

1. Conectar o repositório `vidift-max/blogger-cannibalization-mcp` em Workers Builds.
2. Usar a branch `feat/editorial-central-nine-blogs` depois que esta alteração for integrada.
3. Definir o Root directory como `cloudflare/editorial-sync`.
4. Fazer o primeiro deploy de criação do Worker com `npm test && npx --yes wrangler deploy`.
5. Em Settings → Variables and Secrets, adicionar o Secret `EDITORIAL_SYNC_TOKEN`, copiando o valor de `MCP_EDITORIAL_TOKEN` do serviço `blogger-cannibalization-ai` no Render. Não compartilhar esse valor.
6. Manter `EDITORIAL_SYNC_URL` conforme o valor público já definido em `wrangler.toml`.
7. Abrir `/healthz`. O resultado esperado é HTTP 200 com `configured: true`. Sem o Secret, o Worker falha fechado e não envia a chamada; cadastre-o antes do próximo horário do Cron.

## Segurança e comportamento

- O Worker só aceita como destino o host HTTPS exato `blogger-cannibalization-ai.onrender.com` e o caminho `/internal/editorial-sync`.
- Não há rota pública para disparar sincronização manual.
- O endpoint de saúde não revela URL nem segredo.
- Redirecionamentos HTTP são bloqueados.
- A chamada tem timeout de 12 minutos para permitir a inicialização do serviço Render Free e a sincronização dos blogs.
- Falhas HTTP são registradas com status; o corpo da resposta não é armazenado nem exposto.
- Não há repetição automática de chamadas, evitando sincronizações duplicadas.
- A credencial é mantida apenas como Secret no Cloudflare.

## Testes locais

Na pasta deste Worker:

```bash
npm test
```

## Limites gratuitos

O Worker foi desenhado para uma execução diária, sem banco Cloudflare. O plano Workers Free documenta 100.000 requisições/dia, até 5 Cron Triggers por conta e 10 ms de CPU por invocação. A chamada externa é I/O assíncrona; não há processamento pesado no Worker. Verifique o painel de uso e mantenha o plano Free.
