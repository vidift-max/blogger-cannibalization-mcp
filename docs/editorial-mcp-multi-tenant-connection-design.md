# Arquitetura de conexão segura com plataformas de IA via MCP

Status: especificação de implementação. Não significa que OAuth MCP multiusuário esteja implantado.

## Objetivo do produto

Oferecer um único endereço MCP estável da Central Editorial para clientes compatíveis (por exemplo, ChatGPT e Claude), com autorização individual por usuário e por cliente de IA. O usuário configura cada plataforma de IA uma vez; não repete a configuração por artigo. A conexão nunca concede acesso irrestrito à conta Blogger nem permissão de publicação.

## Limite importante de experiência

Um endereço MCP não conecta uma conta de IA sozinho. Cada plataforma cliente exige que o usuário adicione/autorize o conector no próprio produto. O processo é específico de cada provedor e depende dos planos, recursos e políticas atuais. A Central Editorial deve simplificar isso com URL copiável, instruções curtas e estado de conexão verificável; não prometer conexão automática de um clique nem acesso universal a todos os planos.

ChatGPT: a documentação atual descreve conexão de servidor MCP personalizado pela experiência web e fluxo OAuth para servidores autenticados. Clientes móveis não oferecem a configuração de servidor MCP personalizado indicada na documentação.
Claude: conectores MCP remotos aceitam URL do servidor e métodos de autenticação incluindo OAuth; o usuário adiciona o conector e autoriza conforme a interface/conta Claude.

## UX na Central Editorial

Área separada da pesquisa de conteúdo:

- Toggle: **Permitir conexão de plataformas de IA**. Desligado por padrão até o usuário ativar explicitamente.
- Endereço estável: `https://blogger-cannibalization-ai.onrender.com/mcp` (endereço de produção ilustrativo; confirmar domínio definitivo antes de exibir).
- Botão **Copiar endereço MCP**.
- Instruções por cliente: ChatGPT e Claude, com links oficiais de ajuda e aviso sobre requisitos de plano/dispositivo.
- Estado por cliente: Não conectado / Aguardando autorização / Conectado / Autorização expirada / Revogado / Indisponível.
- Ações: Verificar conexão, Revogar ChatGPT, Revogar Claude, Desativar todas as conexões.
- O toggle apenas habilita/desabilita a aceitação de conexões externas para aquele usuário. Não marca cliente como conectado.
- A ativação do monitoramento automático do feed é um controle separado, mantido na Central Editorial. Monitoramento é executado pela plataforma; MCP permite que a IA consulte o catálogo sincronizado quando uma conversa/tarefa invoca as ferramentas. MCP não significa que o modelo executa tarefas continuamente em segundo plano.

A tela de pesquisa permanece separada: prompt pontual, abrir IA, executar pesquisa e colar resposta. Se o MCP não estiver disponível, o prompt inclui um resumo/exportação atual do catálogo do Blogger selecionado como alternativa manual.

## Modelo de autorização

Implementar OAuth 2.1 Authorization Code + PKCE S256 para o servidor MCP, seguindo a especificação MCP Authorization e requisitos de clientes suportados. A dependência atualmente registrada no projeto é `@modelcontextprotocol/sdk` 1.32.2; exemplos/documentação da linha SDK v2 e pacotes separados (`@modelcontextprotocol/server`, `@modelcontextprotocol/express`) não podem ser copiados como se estivessem disponíveis nessa versão. Antes de integrar middleware OAuth do SDK, confirmar os exports e a compatibilidade exata da versão instalada. A primeira implementação deve manter o resource server fechado até que a verificação de token esteja integrada e testada.

- Resource server MCP verifica assinatura, issuer, audience/resource, exp/nbf, scopes, client e revogação em toda requisição.
- Authorization server publica discovery metadata e Protected Resource Metadata; implementar endpoints de authorization, token, revocation e JWKS/discovery conforme necessário.
- Suportar Client ID Metadata Documents (CIMD) e/ou Dynamic Client Registration (DCR) para os clientes compatíveis, sem assumir que todos os clientes implementam o mesmo método.
- Não usar token estático global `MCP_EDITORIAL_TOKEN` nem `MCP_EDITORIAL_USER_ID` como autenticação de clientes SaaS.
- Tokens de acesso curtos, refresh token rotativo, armazenamento somente hash/seguro, detecção de reuse, revogação e trilha de auditoria.
- Não expor tokens em URL, query string, HTML, logs ou prompt.
- Scopes mínimos e somente leitura: `editorial:catalog:read`, `editorial:sync:read`. Não criar scopes de publicação/edição/exclusão.
- Consentimento identifica claramente a conta da plataforma, o Blogger atualmente selecionado e os dados acessíveis.
- Cada conexão é registrada por user_id + OAuth client/provider + grant; tokens de clientes diferentes são independentes.

## Isolamento multi-tenant e Blogger ativo

- Identidade do usuário vem exclusivamente do token OAuth validado no servidor; nunca de `user_id`, `blog_id` ou cabeçalho informado livremente pelo cliente.
- A concessão OAuth fica vinculada ao `blog_id` selecionado e confirmado na tela de consentimento; a identidade do usuário vem exclusivamente do token validado.
- Em cada chamada, validar que o Blogger vinculado à concessão ainda pertence ao mesmo `user_id` e continua sendo o Blogger ativo salvo. Se o usuário trocar o Blogger ativo, a conexão antiga deixa de servir conteúdo e exige nova autorização explícita para o novo Blogger.
- As ferramentas MCP não listam nem pesquisam todos os blogs da conta. Não expor ferramenta `list_blogs` no escopo de IA.
- Todas as consultas exigem `user_id` e `blog_id` derivados da concessão; nunca aceitar IDs de usuário/blog fornecidos livremente nos argumentos das ferramentas.
- Se não houver Blogger ativo, monitoramento desativado, autorização Blogger expirada ou sincronização incompleta, responder com estado explícito e não retornar conteúdo de outro blog.
- Troca de Blogger e revogação são auditadas. Não compartilhar cache entre usuários ou blogs; chaves de cache incluem user_id + blog_id.

## Ferramentas MCP permitidas na primeira versão

Somente leitura:
1. `get_selected_blog_status`: identificação mínima do blog ativo, monitoramento e frescor.
2. `get_selected_blog_catalog_summary`: contagem e timestamp de artigos/páginas do blog ativo.
3. `search_selected_blog_catalog`: pesquisa de artigos/páginas exclusivamente do blog ativo.
4. `get_selected_document`: detalhes de documento pertencente ao blog ativo.
5. `get_selected_blog_editorial_brief`: atualiza/verifica feed do blog ativo e avalia tema/canibalização.
6. `get_selected_blog_sync_status`: estado e falhas recentes de sincronização daquele blog.

Não disponibilizar ferramentas de publicar, editar, excluir, alterar configurações Blogger, trocar Blogger ativo ou consultar todos os blogs. Não retornar conteúdo integral de artigos por padrão; limitar trechos e campos ao necessário para análise.

## Monitoramento do feed

- Monitoramento contínuo é responsabilidade do backend/worker agendado, não do ChatGPT/Claude.
- Preferência por usuário + blog ativo persistida no banco; a caixa do UI representa a intenção, mas o estado visual de ativo só aparece após confirmar configuração e primeira sincronização válida.
- MCP consulta os dados sincronizados e pode solicitar refresh do blog ativo se a política permitir. A chamada MCP não é o cron e não garante execução em segundo plano pelo modelo.
- A IA não recebe notificações espontâneas do servidor na primeira versão; consulta quando invocada em conversa/tarefa.

## Migração segura do MCP legado existente

O código atual possui `MCP_EDITORIAL_TOKEN` e `MCP_EDITORIAL_USER_ID` globais e ferramentas com caminhos de consulta multi-blog (por exemplo, `list_blogs`, `search_editorial_catalog`, `refresh_blog`). Esse mecanismo não é uma base aceitável para SaaS multiusuário. Antes de habilitar clientes externos:
- manter a rota indisponível por padrão quando OAuth multiusuário não estiver pronto;
- remover ou isolar a autenticação global estática;
- eliminar ferramentas multi-blog e substituir por ferramentas limitadas ao Blogger ativo;
- adicionar testes de isolamento entre dois usuários e dois blogs;
- validar revogação, expiração, PKCE, escopo, audience e rejeição de tokens inválidos.

## Sequência de implementação

1. Inventariar schema atual de conta, seleção de Blogger, monitoramento, sessões e auditoria.
2. Criar migração aditiva para OAuth clients/grants/tokens/revocation e preferência de conexão, com índices e constraints de ownership.
3. Implementar endpoints OAuth/MCP Authorization e discovery compatíveis com clientes-alvo.
4. Implementar verificação de access tokens e contexto de usuário/blog ativo em middleware por requisição.
5. Refatorar ferramentas MCP para somente leitura e escopo de um único Blogger ativo.
6. Implementar toggle, URL copiável, instruções e estado por cliente na Central Editorial.
7. Testes automatizados de protocolo, autorização, revogação, isolamento, rate limit e prompt injection.
8. Teste manual de compatibilidade em ChatGPT web e Claude, com contas/planos suportados.
9. Só depois habilitar a funcionalidade em produção mediante checkpoint separado.

## Critérios de aceite

- URL MCP não contém segredo e pode ser compartilhada sem conceder acesso.
- Um cliente IA só acessa dados após OAuth consentimento válido.
- Duas contas diferentes não conseguem ler dados uma da outra, mesmo adulterando parâmetros.
- Uma conta com vários Blogs só expõe o Blogger ativo, nunca a lista ou o corpus completo.
- Token revogado/expirado perde acesso imediatamente ou dentro do limite documentado.
- Acesso MCP é read-only e não publica nem altera Blogger.
- Desativar a opção impede novas chamadas para aquele usuário sem afetar outros clientes/usuários.
- Conexão é feita uma vez por cliente IA, não por artigo; reconexão só se revogada/expirada ou exigida pelo provedor.
- A interface não afirma “conectado” sem prova de autorização válida.
- A alternativa manual de prompt + contexto continua disponível quando MCP não for compatível.


## Decisões técnicas registradas — preparação OAuth

- O projeto usa atualmente `@modelcontextprotocol/sdk` 1.32.2 no lockfile. A documentação atual da linha v2 não é prova de que os mesmos helpers/exportações estejam presentes na linha v1.32.2; não adicionar imports de pacotes separados sem confirmar a compatibilidade.
- A tabela de grants 025 vincula authorization code, refresh token e access token a `user_id + client_id + blog_id`. O comportamento documentado foi alinhado a esse vínculo: a troca do Blogger ativo exige nova autorização para evitar troca silenciosa de escopo de dados.
- Tokens opacos com alta entropia e hash SHA-256 no banco são a estratégia inicial considerada. O resource server deverá consultar e validar hash, expiração, revogação, audience/resource e scopes em cada requisição; não confiar apenas em decodificação local.
- Helpers puros de validação PKCE S256, URI de redirect exata, resource exato, scopes read-only e token opaco foram adicionados em `src/editorial-mcp-oauth-primitives.js`, com testes em `test/editorial-mcp-oauth-primitives.test.js`. Eles ainda não constituem um Authorization Server e não habilitam o MCP.
- A revisão encontrou uma referência indefinida `env` no teste de origem de `test/editorial-mcp-auth.test.js`; corrigida para `legacyEnv`.
- Ainda faltam: descoberta OAuth/Protected Resource Metadata, cadastro/validação de cliente (incluindo CIMD/DCR conforme compatibilidade), consentimento com sessão e CSRF, emissão/consumo atômico de authorization code, endpoint token, refresh rotation/reuse detection, revogação, verificação bearer no MCP, refatoração de todas as ferramentas para blog único e testes de integração.


## Registro técnico — clientes OAuth e consentimento pendente

- Confirmada a API real de `@modelcontextprotocol/sdk` 1.32.2 no repositório upstream: `OAuthServerProvider`, `OAuthRegisteredClientsStore`, `authorizationHandler`, `tokenHandler`, `clientRegistrationHandler` e `metadataHandler` existem nessa versão. Os caminhos de import devem ser confirmados pelo mapa `exports` do pacote; não usar os nomes da linha v2.
- Criado `src/editorial-mcp-oauth-clients.js`: store de clientes DCR compatível com a interface da versão 1.32.2, restrito a clientes públicos (`token_endpoint_auth_method=none`), authorization code, resposta `code`, redirect URIs HTTPS (ou loopback HTTP) e allowlist exata. Segredos de cliente não são armazenados.
- Criado `test/editorial-mcp-oauth-clients.test.js` com testes de registro, cliente público, redirect inseguro, fluxo não suportado e cliente desconhecido.
- Criada migração aditiva `026_editorial_mcp_authorization_requests.sql` para requisições de consentimento de curta duração, vinculadas a usuário, sessão (hash), cliente e Blogger; segredo da transação e sessão ficam apenas como hashes. O Blogger pode permanecer nulo até o usuário escolhê-lo na tela de consentimento.
- A revisão da API da plataforma não encontrou, nas rotas de catálogo atuais da branch, uma API inequívoca que exponha o Blogger ativo persistido para ser consumido pelo OAuth. Por isso, a tela de consentimento deve exigir que o usuário escolha um Blogger de sua própria conta, validar ownership no servidor e vincular a concessão a esse único blog. Não aceitar `blog_id` sem validação e não presumir que a lista `GET /blogs` representa um Blogger ativo.
- A rota de autorização, a tela/POST de consentimento, a emissão/consumo atômico do código, token/refresh/revogação, verificação bearer e integração ao MCP ainda não foram implementadas. O MCP continua fail-closed.

## Implementação incremental — armazenamento do consentimento

- Adicionado `src/editorial-mcp-oauth-consent.js`, uma camada de persistência isolada para requisições de consentimento vinculadas a `user_id + session_hash + client_id`.
- A criação valida PKCE S256, scopes read-only, resource HTTPS exato e redirect URI presente na allowlist registrada do cliente. O toggle `external_connections_enabled` precisa estar ativo antes de criar uma requisição.
- O segredo opaco da transação é retornado uma única vez ao chamador; somente seu SHA-256 é persistido. A leitura da pendência exige o mesmo usuário e hash da sessão do navegador, pendência não consumida, não expirada e toggle ainda ativo.
- A aprovação é uma única instrução SQL com CTE: consome a pendência e insere o authorization code hash somente se a sessão/usuário correspondem, o toggle continua ativo e o Blogger escolhido pertence ao mesmo usuário. O código opaco é retornado uma única vez; o banco recebe somente o hash.
- Testes em `test/editorial-mcp-oauth-consent.test.js` cobrem os vínculos, validações, toggle, ownership e consumo/emissão atômicos.
- Limite explícito: isso é somente a camada de armazenamento/consentimento. Ainda não existem endpoints HTTP, tela mobile-first de escolha do Blogger, emissão de tokens, refresh rotation, revogação, resource-server bearer ou integração request-scoped com as ferramentas MCP. O MCP permanece desativado/fail-closed.
- Nenhum teste foi executado localmente nesta etapa; a CI deve ser consultada pelo SHA após o push. A migration 025/026 não foi aplicada em produção.

## Implementação incremental — ciclo de tokens OAuth e endpoints

- Adicionado `src/editorial-mcp-oauth-tokens.js`: troca de authorization code com validação PKCE S256 e consumo de uso único; access tokens curtos; refresh tokens com rotação; validação de access token por resource e scopes; revogação.
- Os valores opacos de access/refresh token são devolvidos uma única vez; o banco recebe somente SHA-256.
- A rotação mantém a concessão vinculada ao mesmo `user_id + client_id + blog_id + scope + resource`. Reutilização de refresh token consumido revoga toda a família, inclusive os access tokens associados.
- Migration 025 foi atualizada antes de ser aplicada para adicionar `family_id` aos access tokens. Continua pendente em produção.
- Corrigido o Dynamic Client Registration: o Authorization Server gera o `client_id` UUID; o cliente não escolhe o próprio identificador. `client_uri`, quando informado, exige HTTPS.
- Adicionado `src/editorial-mcp-oauth-routes.js` com endpoints `POST /oauth/register`, `POST /oauth/token` e `POST /oauth/revoke`, com respostas sem cache, validação de cliente e resource configurado.
- As rotas OAuth foram montadas em `src/index.js` com limite de 30 requisições por IP/minuto.
- Limites atuais: ainda não há `/oauth/authorize`, tela de consentimento, OAuth discovery metadata, protected resource metadata ou conexão do bearer validado ao transporte MCP. Portanto o cliente ainda não consegue completar o fluxo de conexão. O resource URL precisa ser configurado explicitamente em `EDITORIAL_MCP_RESOURCE_URL`; sem ele, troca de tokens falha fechada.
- Testes do store de tokens cobrem troca de código, PKCE incorreto, rotação, reutilização, validação de scopes/resource e revogação. CI ainda precisa executar.

## Reforço de validação em tempo real — conexão habilitada e ownership

- A validação de cada access token agora exige, além de hash válido, expiração, resource e scopes, uma linha ativa em `editorial_mcp_user_settings` com `external_connections_enabled=TRUE`.
- A mesma consulta exige que o `blog_id` ainda pertença ao `user_id` da concessão por meio de JOIN com `blogs`. Se a conexão for desativada ou o vínculo de propriedade deixar de existir, o token existente deixa de validar imediatamente, sem esperar expirar.
- O teste de tokens verifica o JOIN de settings/ownership e a resposta nula quando o banco não retorna concessão elegível.
- Isto fortalece o resource-server store, mas ainda não conecta o validador ao transporte MCP. A rota `/mcp` permanece fail-closed; não interpretar esta alteração como conexão funcional.
- Alterações de código e testes estão na branch de desenvolvimento; nenhum teste local foi executado nesta etapa e a CI ainda precisa ser observada para os commits atuais.


## Continuação — revogação completa por família e revisão da sessão (dezembro/2026)

- A revogação OAuth agora trata access token e refresh token como credenciais da mesma família. Revogar um access token localiza seu `family_id` e revoga também todos os refresh tokens e access tokens associados, impedindo que um refresh token sobrevivente emita um novo access token após a revogação.
- Teste dedicado cobre a revogação da família a partir de um access token.
- Revisão das rotas de autenticação confirmou que `currentUser` valida o cookie de sessão `sid`, verifica `user_sessions.id_hash` e define `req.user` e `req.sessionHash`; `requireCsrf` compara o token CSRF apresentado com o hash da sessão.
- A implementação atual mantém esses middlewares privados em `routes.js`; o roteador OAuth ainda não recebe esses middlewares e não tem endpoint de autorização/consentimento. A próxima integração deve reutilizar os middlewares existentes por injeção/exportação controlada, sem duplicar validação de sessão ou criar um mecanismo paralelo.
- A lista `GET /blogs` consulta a conta Blogger e sincroniza a lista de blogs para o usuário autenticado; não representa por si só um Blogger ativo selecionado. O consentimento continuará exigindo escolha explícita de um único blog e validação de ownership na consulta de aprovação.
- O endpoint MCP existente ainda usa a autorização legada, não o contexto do token OAuth. Não anunciar a conexão como funcional antes de trocar o transporte para um contexto request-scoped derivado exclusivamente do Bearer token.
- A CI não retornou execuções para o head desta alteração durante a verificação. Os testes novos ainda não foram confirmados por execução; não há declaração de aprovação.

## Endpoints de autorização por sessão — primeira integração

- `currentUser` e `requireCsrf` agora são exportados de `routes.js` e injetados no roteador OAuth. A validação de sessão não foi duplicada: continua usando o cookie `sid`, o hash armazenado em `user_sessions` e o hash CSRF da mesma sessão.
- `GET /oauth/authorize` exige sessão autenticada. Valida `response_type=code`, resource exato, cliente cadastrado, redirect URI registrada, PKCE S256 e scopes permitidos por meio de `createEditorialMcpConsentStore`. Cria transação de consentimento vinculada ao usuário e ao hash da sessão e retorna os Blogger daquele usuário para a interface de escolha.
- `POST /oauth/authorize/approve` exige a mesma sessão e CSRF. O consent store consome a transação atomicamente, verifica que o Blogger pertence ao usuário e emite código de uso único vinculado a cliente, redirect URI, resource e PKCE. O servidor redireciona somente para a redirect URI validada e inclui code/state.
- A lista de Blogger retornada é limitada por `WHERE user_id=$1`; o blog escolhido é novamente validado na aprovação. Nenhum `user_id` do corpo ou querystring é aceito como identidade.
- Os endpoints estão preparados para a interface de consentimento, mas a experiência visual ainda não foi construída. O GET retorna dados JSON, não uma página de consentimento pronta. Não anunciar como fluxo completo de conexão até criar a UI, metadata/discovery e integrar o Bearer token ao transporte MCP.
- A conexão permanece desabilitada por padrão; `createRequest` falha quando `external_connections_enabled` não está habilitado.
- As migrations 025/026 continuam pendentes em produção; endpoints não devem ser habilitados em produção até revisar/aplicar migrations em ambiente autorizado e executar teste de ponta a ponta.

## Interface de consentimento e gestão de conexões

- `GET /oauth/authorize` agora apresenta uma página HTML responsiva para tablet/celular, com o nome da aplicação cliente, escolha obrigatória de um único Blogger e descrição explícita das permissões somente leitura. Os nomes/URLs de blogs são escapados antes de entrar no HTML.
- O formulário envia transação e token CSRF da sessão para `POST /oauth/authorize/approve`; o backend volta a validar sessão, CSRF, expiração, transação, estado de opt-in e propriedade do Blogger antes de emitir o código.
- Configurações autenticadas: `GET/POST /oauth/settings` leem e alteram o opt-in individual por usuário. Desativar o opt-in invalida imediatamente o uso de access tokens porque o validador exige a configuração habilitada em cada chamada.
- `GET /oauth/connections` lista clientes que emitiram access tokens para a conta; `DELETE /oauth/connections/:clientId` revoga tokens de acesso e refresh daquele cliente apenas para o usuário autenticado.
- A tela Configurações agora contém o toggle “Permitir conexão de plataformas de IA”, endereço MCP copiável, listagem e botão de revogação. A autorização dentro de cada plataforma permanece necessária e separada.
- O endereço MCP exibido é informativo e ainda não deve ser usado para conexão externa. O endpoint `POST /mcp` ainda não valida tokens OAuth por requisição nem injeta contexto de usuário/blog autorizado nas ferramentas; o transporte MCP permanece bloqueado para clientes externos até essa integração.
- A migration 025 continua pendente em produção. Em ambientes sem a tabela, a interface apresenta indisponibilidade em vez de simular conexão ativa. Não realizar deploy nem ativar serviços antes da integração do resource server e da validação completa.

## Implementação de transporte OAuth MCP (branch de desenvolvimento)

Em 11/12/2026, foi adicionada à branch `feat/chatgpt-editorial-template-architecture` uma implementação inicial, ainda não liberada para produção:

- `POST /mcp` passa a exigir Bearer token validado no banco, com resource URL exata, usuário, cliente, Blogger e escopos derivados da concessão OAuth.
- A autenticação da requisição cria um contexto imutável `req.editorialMcpAuth`; valores de `user_id`, `blog_id` ou `client_id` enviados pelo cliente não são usados como identidade.
- O servidor OAuth MCP novo oferece somente ferramentas de leitura do Blogger vinculado à concessão: status, status de sincronização, resumo do catálogo, pesquisa, documento e briefing editorial. Nenhuma ferramenta recebe `blog_id` como argumento.
- As consultas de artigos e páginas filtram simultaneamente por `user_id` e pelo único `blog_id` da concessão. A atualização do catálogo usa o ID Blogger dessa mesma concessão.
- Foram adicionados builders e rotas de discovery para OAuth Authorization Server Metadata e Protected Resource Metadata, publicados somente quando `EDITORIAL_MCP_RESOURCE_URL` HTTPS estiver configurada.
- O endpoint antigo multi-blog permanece no código histórico, mas não é mais montado em `POST /mcp`; a rota atual usa o middleware OAuth e o servidor de ferramentas restritas.
- Testes específicos cobrem Bearer inválido, identidade imutável, rejeição de resource/escopo divergente, ausência de ferramentas multi-blog, montagem do middleware e metadados.

### Limitações ainda abertas antes de habilitar clientes

- A concessão permanece vinculada ao Blogger escolhido na tela OAuth; ainda é necessário confirmar a regra de bloqueio/reautorização quando o usuário altera o Blogger ativo na Central Editorial.
- É necessário validar o formato real de retorno de sincronização e a compatibilidade do endpoint Streamable HTTP com cada cliente (ChatGPT, Claude e outros).
- A URL pública final depende de configurar e validar `EDITORIAL_MCP_RESOURCE_URL` no ambiente correto; não usar o endereço ilustrativo como confirmação de disponibilidade.
- As rotas de discovery não bastam para declarar prontidão. Também faltam teste ponta a ponta de autorização/token/refresh/revogação e teste real de cliente externo.
- As migrações OAuth 025/026 continuam pendentes de aprovação/aplicação no banco de produção. Não executar automaticamente.
- Nenhum deploy, merge, conexão real externa ou acesso de produção foi feito por esta implementação.


## Auditoria de seleção ativa do Blogger e contrato de sincronização (11/12/2026)

A inspeção do head da branch de desenvolvimento confirmou que o consentimento grava o `blog_id` escolhido e que o token store valida ownership por `blogs.id + blogs.user_id`, mas **não existe nesta branch uma fonte persistida de Blogger ativo**: `GET /blogs` apenas sincroniza/lista os blogs da conta; não há rota de seleção nem coluna de seleção encontrada nas migrations 001–026. Portanto, não é seguro tratar a seleção feita na tela OAuth como se fosse a seleção ativa da Central Editorial.

A pesquisa no branch padrão encontrou código em `refreshBloggerCatalog` que consulta `blogs.is_active`, mas essa coluna não está na migration inicial nem nas migrations OAuth 025/026 do head de desenvolvimento. Não copiar essa referência isoladamente: sem migration e fluxo de escrita correspondentes, ela pode causar erro de coluna inexistente.

Contrato confirmado em `src/blogger-sync.js`: `syncBlog(userId, bloggerBlogId)` retorna `total_blogs`, `discovered_blogs`, `successful_blogs`, `failed_blogs` e `results[]`; cada resultado bem-sucedido usa `status: 'success'`, `posts_seen` e `pages_seen`. O teste `syncComplete` do MCP usa corretamente esse formato. A tabela `sync_runs` é gravada com `status`, `started_at`, `finished_at`, `posts_seen`, `pages_seen` e `error_message`, que correspondem à consulta da ferramenta de status.

### Gate obrigatório antes de liberar a conexão

1. Implementar uma fonte única persistida de Blogger selecionado por usuário (com ownership e unicidade por usuário), sem depender de estado local do navegador nem de uma coluna presumida.
2. Criar endpoint autenticado/CSRF para selecionar um Blogger, e devolver o selecionado no GET de blogs/estado da Central Editorial.
3. Fazer a troca do Blogger invalidar a concessão MCP antiga para uso (retornar erro de reautorização), sem trocar o `blog_id` dentro de um token já emitido.
4. Atualizar o token validator para comparar o `blog_id` da concessão com o Blogger atualmente selecionado; testar troca, usuário diferente, blog de outro usuário, toggle desabilitado e token revogado.
5. Integrar a interface de criação para persistir a seleção ao trocar o Blogger e manter fallback seguro quando não houver seleção.

Até esses itens e migrations novas serem revisados/testados, manter o MCP externo bloqueado. Nenhuma migration, deploy ou alteração em produção foi feita nesta auditoria.


## Seleção persistida do Blogger e invalidação de grants — implementação em desenvolvimento

- Migration `027_editorial_selected_blog.sql` cria `editorial_selected_blogs`, com uma linha por usuário e FK composta para garantir que o Blogger pertence ao mesmo usuário.
- `GET /api/blogs` devolve `selectedBlogId`; `PUT /api/blogs/selected` exige sessão e CSRF, valida ownership e persiste a escolha.
- Ao mudar o Blogger, a rota revoga permanentemente access e refresh tokens vinculados a outros blogs daquele usuário. A validação do token também exige igualdade entre o `blog_id` do grant e a linha atual de `editorial_selected_blogs`; voltar ao Blogger antigo não reativa tokens revogados.
- A tela de criação restaura a seleção persistida e salva mudanças antes de liberar a análise. O link do botão flutuante pode solicitar outro Blogger, mas essa escolha passa pelo mesmo endpoint e validação.
- A tela de consentimento OAuth pré-seleciona o Blogger ativo e a aprovação revalida que ele continua sendo o selecionado; mudança durante o consentimento invalida a aprovação.
- A migration 027 ainda não foi aplicada em produção. Até ser aplicada em ambiente aprovado, as rotas falham de forma explícita e o MCP permanece bloqueado. Não há merge/deploy nem autorização externa efetiva.


### Endurecimento adicional da seleção ativa

- A rotação de refresh token agora exige que a seleção atual ainda corresponda ao Blogger do grant e que o opt-in externo permaneça ligado; divergência revoga a família inteira.
- A troca de authorization code para tokens revalida seleção e opt-in dentro da própria instrução SQL que consome o código, evitando emitir tokens para uma autorização que ficou obsoleta durante o consentimento.
- Desativar “Permitir conexão de plataformas de IA” revoga access e refresh tokens existentes, além de bloquear novas validações. Reativar o toggle exige uma nova autorização.
