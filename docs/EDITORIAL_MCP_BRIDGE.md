# Editorial MCP — Central de nove blogs

## Estado desta implementação

A ponte MCP usa Streamable HTTP em `POST /mcp`, com autenticação Bearer e limitação de requisições por IP. Ela permanece desativada até que `MCP_EDITORIAL_TOKEN` e `MCP_EDITORIAL_USER_ID` estejam configurados no ambiente do serviço.

O usuário MCP é definido no servidor, não pelo cliente. Todas as consultas ao catálogo filtram explicitamente por esse `user_id`; os IDs de blog enviados pelo cliente nunca ampliam esse escopo.

## Ferramentas

- `list_blogs`
- `get_sync_status`
- `refresh_blog`
- `search_editorial_catalog`
- `get_article_details`
- `find_related_articles`
- `check_cannibalization`
- `get_editorial_opportunities`
- `get_editorial_brief` (compatibilidade)

A ponte é somente leitura para conteúdo editorial. `refresh_blog` apenas solicita sincronização do Blogger; não altera nem publica artigos.

## Sincronização

A Blogger API é a fonte de verdade. Cada execução faz uma varredura paginada do inventário de artigos e páginas, mas só grava o conteúdo quando há mudança detectável. O catálogo registra última visualização, estado de disponibilidade e hash do conteúdo. Documentos que deixam de aparecer são marcados como `missing`; não são apagados.

O endpoint autenticado `POST /api/blogs/sync-all` inicia a sincronização de todos os blogs conectados. `GET /api/sync/status` mostra o estado por blog e o histórico recente.

## Configuração de implantação

Definir no ambiente do serviço, fora do Git:

- `MCP_EDITORIAL_TOKEN`: segredo Bearer forte.
- `MCP_EDITORIAL_USER_ID`: ID numérico do usuário proprietário do catálogo.
- `MCP_EDITORIAL_ALLOWED_ORIGINS`: origens de navegador permitidas, separadas por vírgula (opcional).

Não colocar tokens no repositório nem compartilhá-los no chat. Sem essas variáveis, o endpoint retorna `503`.

## Limite de integração com ChatGPT

A existência do endpoint MCP não conecta automaticamente o GPT-6. Ainda será necessário cadastrar e autorizar esse endpoint em uma integração MCP compatível com a conta/plataforma ChatGPT utilizada e testar chamadas reais. Até essa etapa, o estado correto é **MCP implementado no servidor / GPT-6 ainda não conectado**.

## Atualização automática gratuita (preparada)

Foi incluído um workflow GitHub Actions diário (08:17 UTC) e execução manual. Ele chama `POST /internal/editorial-sync`, protegido pelo mesmo Bearer token e escopo de usuário do MCP. Não cria um serviço Render adicional.

Para ativá-lo após a integração da branch e a configuração do serviço, cadastrar no repositório GitHub os secrets:

- `EDITORIAL_SYNC_URL`: URL base pública do serviço Render (não usar a URL do Blogger).
- `EDITORIAL_SYNC_TOKEN`: o mesmo segredo Bearer configurado como `MCP_EDITORIAL_TOKEN`.

Até esses secrets existirem e o workflow estar na branch padrão do repositório, a atualização automática permanece **preparada, mas inativa**. A sincronização manual autenticada continua disponível pela aplicação.
