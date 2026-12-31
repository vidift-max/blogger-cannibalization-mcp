# Cloudflare Editorial Catalog Sync

Worker pequeno e independente para acionar a sincronização do catálogo editorial dos blogs selecionados e elegíveis.

## Responsabilidade

- Executa duas rotinas independentes:
  - a cada minuto (`* * * * *`), aciona o processamento de correções individuais previamente aprovadas e cujo prazo já venceu em `/internal/auto-apply-due`;
  - diariamente às 08:17 UTC (05:17 no horário de Brasília), executa a sincronização do catálogo via `/internal/editorial-sync`, que processa até cinco contas elegíveis por execução.
- Ambas as chamadas são POST autenticados para a aplicação Blogger SEO Intelligence. A rotina diária continua mesmo se a chamada da fila falhar.
- Usa o token já existente no ambiente da aplicação; o valor é cadastrado como Secret no Cloudflare.
- Não acessa diretamente o Neon nem a API do Blogger. O endpoint da aplicação consulta a fila persistida e pode aplicar no Blogger somente correções previamente aprovadas, após o prazo configurado, com as verificações de integridade e de conteúdo previstas no servidor.
- Não substitui a aplicação principal do Render.
- Não cria D1, KV, R2, filas ou banco novo.

A rota de destino exige o Bearer token configurado como `EDITORIAL_SYNC_TOKEN` no serviço `blogger-cannibalization-ai` do Render. O valor deve ser cadastrado no Cloudflare como Secret `EDITORIAL_SYNC_TOKEN`. Nunca colocar o valor em arquivos Git ou no chat.

## Configuração Cloudflare

1. Conectar o repositório `vidift-max/blogger-cannibalization-mcp` em Workers Builds.
2. Para o deploy de produção, usar a branch estável `feat/editorial-central-nine-blogs` somente depois que as alterações forem revisadas e integradas. Não apontar produção para uma branch de PR em draft.
3. Definir o Root directory como `cloudflare/editorial-sync`.
4. Build command: `npm test`. Deploy command: `npx --yes wrangler deploy`. Não usar `npm test && npx --yes wrangler deploy` como build command se o painel separar build e deploy.
5. Em Settings → Variables and Secrets, adicionar o Secret `EDITORIAL_SYNC_TOKEN`, copiando o valor de `EDITORIAL_SYNC_TOKEN` do serviço `blogger-cannibalization-ai` no Render. Não compartilhar esse valor.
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

## Diagnóstico de Workers Builds

Se o log mostrar que `npm test` passou e o comando seguinte executou `npx wrangler preview`, mas falhou com `missing a previews block`, isso é uma configuração de deploy do painel, não uma falha dos testes do Worker. Para este serviço de produção, configure no painel:

- Build command: `npm test`
- Deploy command: `npx --yes wrangler deploy`
- Root directory: `cloudflare/editorial-sync`

Não use `npx wrangler preview` como Deploy command. O Preview não deve receber a URL real do endpoint de produção nem o Secret de produção. Não é necessário adicionar `previews.vars` para corrigir o deploy de produção.
