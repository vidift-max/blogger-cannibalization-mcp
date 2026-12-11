# Estado de implementação — fluxo editorial

Este documento separa funcionalidades existentes de requisitos ainda pendentes. A presença de um requisito na especificação não significa que esteja implementado.

## Implementado na branch de desenvolvimento

- Prompt ChatGPT gerado pelo sistema com data, idioma, categoria, tipo de conteúdo, mercado e assunto.
- Seleção obrigatória de um único Blogger; o backend limita a consulta do catálogo ao usuário e ao blog selecionado.
- Monitoramento do feed e verificação inicial aplicados ao Blogger selecionado.
- Resposta ChatGPT colada manualmente e incorporada ao briefing Claude como contexto externo não confiável.
- Prompt Claude gerado pelo sistema; execução e retorno de Claude permanecem manuais.
- Biblioteca de arquitetura HTML versionada por escopo (both/article/page), com prioridade do tipo específico e histórico.
- Extração estrutural offline com árvore semântica, classes permitidas, plano de layout, contagens e indicadores de requisitos; HTML, texto, URLs, scripts e CSS/JS originais não são persistidos.
- Biblioteca global CSS/JavaScript versionada por conta; validação de código e bloqueio de execução de JavaScript na prévia.
- Renderizador com reconstrução limitada de wrappers e distribuição de blocos em slots reconhecidos.
- Prévia isolada com larguras de referência mobile/tablet/desktop.
- Rascunhos privados com histórico, arquitetura e biblioteca global fixadas; exportação manual separada de HTML, CSS e JavaScript.
- Botão flutuante + no shell, com ações Nova postagem/Nova página, suporte de teclado/Escape, ARIA, reduced-motion, espaço para rolagem e preservação validada do blogId selecionado.
- Caixa de resposta ChatGPT posicionada imediatamente abaixo do prompt de pesquisa.

## Atualização — sessão de pesquisa ChatGPT

- Adicionada migração 023 para armazenar prompt, escolhas, resposta colada do ChatGPT e briefing Claude por usuário e Blogger.
- Adicionadas rotas autenticadas para criar sessões, listar as 30 mais recentes do Blogger selecionado e atualizar a resposta/briefing; consultas e alterações usam user_id e blog_id/ID da sessão.
- A tela salva o prompt assim que ele é gerado, mostra histórico resumido do Blogger selecionado e salva a resposta ChatGPT junto ao briefing Claude quando o usuário aciona a atualização.
- Adicionado link para abrir ChatGPT em nova aba. O link não transfere catálogo nem contexto automaticamente; a cópia/colagem e o uso do MCP continuam manuais.
- A migração 023 ainda precisa ser aplicada no ambiente de desenvolvimento/teste antes de usar essas rotas. Não foi aplicada em produção.
- A restauração de uma sessão antiga diretamente nas caixas ainda não está implementada; o histórico atual é uma lista de registros e estados.

## Atualização — recuperação de pesquisas salvas

- Cada item do histórico agora oferece a ação “Reabrir esta pesquisa”.
- A recuperação busca prompt ChatGPT, resposta colada, briefing Claude, tópico, tipo de conteúdo e escolhas de pesquisa salvas.
- O endpoint de detalhe exige autenticação e consulta por ID da sessão + user_id + blog_id; a interface também confere se o registro pertence ao Blogger atualmente selecionado.
- A recuperação restaura os campos sem gerar nova pesquisa nem chamar APIs externas.
- O briefing restaurado fica disponível para copiar; se a resposta ChatGPT for alterada, a proteção de briefing desatualizado volta a bloquear a cópia conjunta até atualizar o pacote Claude.
- Os testes estáticos foram atualizados, mas ainda não foram executados em CI. A migração 023 continua pendente de aplicação em ambiente de desenvolvimento/teste; não aplicar em produção.

## Parcial — precisa de aprofundamento antes do aceite

- Extração de arquitetura: já gera árvore e layout_plan, mas ainda não captura fielmente todos os breakpoints, slots, proporções e regras de mídia; dependências desconhecidas e acessibilidade exigem inventário mais completo.
- Montagem: suporta wrappers e componentes conhecidos, mas não reproduz arbitrariamente qualquer layout; slots sem correspondência precisam ser identificados sem distribuição aproximada.
- Componentes: há renderização declarativa de carrossel/quiz/abas/chips/disclosure/calculadora; isso não significa que o carrossel já seja alimentado pelo catálogo Blogger.
- Prévia: o iframe é isolado e não executa JS; os botões de viewport são larguras de referência, não substituem teste físico no tablet.

## Pendente — não afirmar como concluído

- Upload real da imagem Hero pelo tablet/computador. A arquitetura R2 Standard no Free está documentada e existe um adaptador opcional com validação de configuração, assinatura SigV4 e testes; ainda não há rota de upload, integração com a interface, bucket/domínio configurados nem armazenamento ativado.
- Armazenamento persistente, URL HTTPS estável, validação de formato/conteúdo/dimensões, limites por conta e associação segura ao slot Hero.
- Inserção e revisão de ALT, dimensões e regras responsivas da Hero na prévia e no rascunho.
- Busca de candidatos do carrossel exclusivamente no catálogo do Blogger selecionado.
- Validação de imagem e URL publicada dos candidatos, prevenção de duplicados/auto-link e exclusão de itens de intenção concorrente quando prejudicial.
- Interface para revisar, remover, reordenar e substituir cards do carrossel.
- Fallback estático acessível quando o componente interativo não estiver aprovado.
- Teste ponta a ponta no tablet real e testes adicionais de isolamento multi-tenant, upload malicioso, URLs e seleção de carrossel.

## Ordem de execução

1. Concluir CI do head atual e revisar o shell no tablet.
2. Definir e implementar armazenamento persistente gratuito para Hero; não usar disco efêmero do Render e não simular sucesso quando a configuração não existir.
3. Implementar upload, validação, endpoint de leitura estável e associação da Hero ao conteúdo.
4. Implementar endpoint de candidatos do carrossel com filtro obrigatório por user_id + blog_id e revisão manual na interface.
5. Integrar Hero e carrossel ao contrato Claude, renderizador, prévia e snapshots de rascunho.
6. Aprofundar extração/slots e adicionar testes de aceitação ponta a ponta.
7. Só considerar PR pronta após todos os checks verdes e revisão visual/funcional.

## Proteções operacionais

- Trabalho somente na branch feat/chatgpt-editorial-template-architecture enquanto a PR estiver em revisão.
- Não mesclar, não aplicar migrations na produção, não fazer deploy de produção e não publicar no Blogger sem checkpoint separado.
- Claude continua sendo executado manualmente pelo usuário.
- Priorizar serviços e limites gratuitos; não habilitar recursos pagos sem autorização explícita.


## Atualização — evidência de CSS/JavaScript na captura da arquitetura

- O inventário agora separa regras responsivas CSS explicitamente observadas de simples dicas inferidas por nomes de classes. Uma classe como `responsive-grid` não é tratada como prova de que os breakpoints foram capturados.
- A análise registra, sem guardar URLs ou código, se o HTML contém blocos CSS inline, referências a folhas de estilo externas, scripts executáveis inline e dependências JavaScript externas.
- O campo `css_and_js_dependency_contents_inspected` permanece falso: referências externas são identificadas, mas seus conteúdos não são buscados nem inspecionados.
- O HTML original, textos, URLs, CSS e JavaScript continuam fora da estrutura persistida. A prévia não executa scripts fornecidos pelo modelo.
- Foram acrescentados testes para distinguir dependências externas, dicas de classes e regras responsivas CSS efetivamente presentes no HTML.
- Limitação importante: HTML-only não permite reconstruir breakpoints definidos em arquivos CSS externos nem o comportamento interno de bibliotecas JavaScript externas. A arquitetura final deve sinalizar essas dependências para revisão, em vez de alegar fidelidade que não foi verificada.
- Estes testes foram adicionados ao repositório, mas ainda não há confirmação de execução local/CI para este novo commit.


## Atualização — tokenizer e mapeamento de slots de imagem

- A captura agora usa tokenizer que respeita aspas ao localizar o fim de uma tag; um caractere `>` dentro de atributo entre aspas não encerra a tag prematuramente.
- Conteúdo interno de script/style/iframe e outros elementos bloqueados é ignorado como texto bruto até o fechamento correspondente; marcação que pareça HTML dentro de JavaScript não vira elemento estrutural.
- O inventário reconhece controles semânticos adicionais (formulário, botão, select, textarea, fieldset e relacionados).
- Cada imagem reconhecida recebe caminho estrutural estável, ordem, classes seguras dos ancestrais, dimensões numéricas, loading, decoding e fetchpriority. URLs, ALT e texto não entram no slot.
- Hero só é classificado quando há sinal explícito (classe de Hero/featured/main-image, fetchpriority high ou data-editorial-slot permitido). A primeira imagem não classificada depois de um Hero reconhecido é marcada como candidata inline, não como certeza. Sem sinal de Hero, nenhuma imagem é promovida silenciosamente.
- Testes adicionados para atributo contendo `>`, marcação falsa dentro de script, posição exata de imagens e ausência de inferência indevida de Hero.
- Ainda é necessário validar a montagem real desses caminhos no renderer e revisar HTML malformado/auto-fechamento de elementos em casos reais. Não há confirmação de execução local/CI neste commit.


## Atualização — resolução segura de slots estruturais de imagem

- Foi adicionada a função `resolveEditorialArchitectureImageSlot`: ela percorre exclusivamente o caminho estrutural salvo e só aceita o nó exato `img`; não procura outra imagem quando o caminho está inválido ou desatualizado.
- A função devolve somente classes e atributos de apresentação permitidos (dimensões, loading, decoding, fetchpriority e marcador editorial), sem URLs, ALT ou texto do modelo.
- Foram adicionados testes para Hero, candidato inline, metadados permitidos, caminhos inexistentes, caminhos que apontam para outro elemento e papéis inválidos.
- Esta etapa é uma proteção de base, não a integração final: o renderizador ainda não recebe os dois assets persistidos (Hero e imagem intermediária), e os caminhos ainda não são usados para injetar esses arquivos na prévia/HTML. Não apresentar a funcionalidade de upload ou posicionamento como concluída.
- Próxima etapa técnica: implementar o registro durável de mídia por usuário/rascunho, endpoints de upload/associação com autorização, depois passar os dois assets ao renderizador e substituir somente os slots confirmados. Se não existir slot Hero ou slot inline claro, exigir escolha explícita em vez de inserir em posição presumida.
- Os testes foram adicionados ao repositório; a execução local/CI ainda precisa ser confirmada.


## Atualização — primeira integração dos assets gerenciados ao renderizador

- `buildEditorialDraft` agora aceita registros de mídia fornecidos pelo backend em dois papéis separados: `mediaAssets.hero` e `mediaAssets.inline`.
- Cada asset precisa ter identificador válido, URL HTTPS, ALT e dimensões válidas. O HTML renderizado preserva o identificador em `data-editorial-asset-id`; o conteúdo não recebe HTML arbitrário do upload.
- Hero só entra quando existe exatamente um slot estrutural classificado como `hero`. A imagem intermediária só entra em slot explicitamente `inline` ou em `inline_candidate` depois de confirmação explícita (`slotConfirmed: true`). Ambiguidade, slot ausente ou caminho inválido não causam substituição automática.
- O renderizador percorre os caminhos dos slots e escolhe o wrapper estrutural ancestral mais próximo. A imagem é inserida dentro desse wrapper, preservando suas classes e hierarquia. A posição exata entre nós de texto arbitrários ainda não é reconstruída; o parser guarda a árvore estrutural permitida, não os textos originais.
- O rascunho retorna `mediaWarnings` para a interface informar quando o asset não foi inserido. Não deve apresentar sucesso de associação quando houver aviso.
- Foram adicionados testes para associação Hero/inline, confirmação de candidato, ausência de inferência de Hero e rejeição de identificadores/URLs inválidos.
- Limite atual: ainda não existe tabela de assets, rota real de upload, validação dos bytes/MIME, associação durável por `user_id + blog_id + draft_id`, nem interface das duas caixas. O backend ainda precisa buscar os registros persistidos e passá-los a `buildEditorialDraft` na criação, atualização, validação e reabertura do rascunho.
- Os arquivos alterados foram commitados na branch de desenvolvimento. A execução dos testes e o CI ainda precisam ser confirmados; nenhum armazenamento foi ativado e nenhuma migração foi aplicada.

## Atualização — preparação do armazenamento de mídia

- Corrigida a canonicalização SigV4 do adaptador R2: timestamp AWS sem milissegundos, normalização de espaços em cabeçalhos e separadores de linhas reais no request canônico. O timestamp exato agora tem uma asserção de teste.
- Adicionada a migração `024_editorial_media_assets.sql` na branch de desenvolvimento. Ela registra assets por usuário e Blogger, permite associação posterior ao rascunho, limita formatos a JPEG/PNG/WebP, registra dimensões, tamanho, ALT, SHA-256, chave e URL públicas e aplica chaves estrangeiras compostas para impedir cruzamento de proprietário/Blogger/rascunho.
- A migração 024 é apenas código versionado. Não foi executada em Neon nem em produção.
- O adaptador R2 continua desativado enquanto não houver bucket, credenciais e domínio HTTPS customizado configurados. Nenhum arquivo foi enviado e nenhuma URL pública foi criada.
- Ainda faltam validação/decodificação real dos bytes de imagem, endpoints multipart com autorização/quotas, gravação coordenada em R2 + banco, associação de assets aos drafts, interface das duas caixas e integração dos assets ao ciclo de preview/salvamento/reabertura.
- Não considerar o upload pronto para teste de ponta a ponta. O teste do adaptador e a suíte completa ainda precisam ser executados em ambiente Node compatível.

## Atualização — diagnóstico privado de prontidão de mídia

- Adicionada a rota autenticada `GET /api/editorial/media/readiness`, montada antes do router geral da API.
- A rota valida a sessão vigente do usuário, retorna `Cache-Control: no-store` e não revela credenciais nem valores de configuração.
- O diagnóstico verifica se a tabela `editorial_media_assets` existe e se as cinco configurações necessárias ao adaptador R2 formam uma configuração HTTPS válida.
- O retorno sinaliza explicitamente que decodificador real e endpoint de upload ainda não existem; portanto `ready` permanece falso mesmo que schema e R2 estejam configurados.
- Adicionado teste estático da proteção de sessão, ausência de exposição de segredos e montagem da rota; incluído o novo módulo no comando de verificação sintática.
- Esta etapa não configura R2, não aplica a migração 024, não envia arquivos e não cria recursos pagos. A execução de testes/CI ainda não foi confirmada.


## Atualização — arquitetura segura de conexão MCP multiusuário

- Criada a especificação `docs/editorial-mcp-multi-tenant-connection-design.md` para conexão com ChatGPT, Claude e outros clientes MCP compatíveis.
- A especificação separa o toggle “Permitir conexão de plataformas de IA” do monitoramento automático do feed e da pesquisa pontual. O endereço MCP é estável e copiável, mas não concede acesso por si só; cada cliente precisa concluir sua autorização OAuth.
- O monitoramento contínuo pertence ao backend/worker. MCP permite consulta quando uma conversa/tarefa invoca as ferramentas; não faz o modelo monitorar ou pesquisar em segundo plano sozinho.
- **Risco identificado no código atual:** `src/editorial-mcp-auth.js` usa `MCP_EDITORIAL_TOKEN` e `MCP_EDITORIAL_USER_ID` globais, e `src/editorial-mcp.js` contém ferramentas que podem consultar múltiplos Blogs. Isso não atende ao SaaS multiusuário e não deve ser divulgado como conector pronto para clientes.
- Próxima implementação deve substituir o token estático por OAuth 2.1 + PKCE, grants separados por cliente IA, scopes read-only, revogação, e contexto de Blogger ativo validado no servidor em cada chamada.
- A URL MCP, sozinha, nunca deve conceder permissão; não inserir tokens em links, prompts ou query strings.
- A documentação oficial atual do ChatGPT descreve OAuth para servidores MCP personalizados e configuração pela web; a documentação Claude descreve conectores MCP remotos com OAuth e configuração própria. A configuração inicial é específica por cliente IA, portanto não prometer conexão automática universal nem suporte em todos os planos/dispositivos.
- Esta etapa é especificação e diagnóstico. OAuth multiusuário, ferramentas limitadas ao Blogger ativo, UI de conexão, testes de isolamento e compatibilidade ChatGPT/Claude ainda não foram implementados. Nenhum deploy, merge ou alteração em produção foi realizado.

- Preparada a migração aditiva `db/migrations/025_editorial_mcp_oauth_grants.sql`: preferências de conexão por usuário, clientes MCP, códigos OAuth PKCE de uso único, tokens de acesso hash e refresh tokens rotativos/revogáveis; cada grant fica associado a `user_id + client_id + blog_id` com FK composta de ownership. Não aplicada em nenhum banco.
- O autenticador legado foi alterado para rejeitar sempre `MCP_EDITORIAL_TOKEN` + `MCP_EDITORIAL_USER_ID` globais. O endpoint MCP fica deliberadamente indisponível até o fluxo OAuth multiusuário estar completo. Isso evita expor acidentalmente o catálogo de um único usuário para todos os clientes externos.
- Atualizados testes para comprovar o bloqueio das credenciais globais e os requisitos essenciais do schema. Testes ainda não executados; a CI não foi consultada nesta etapa.


## MCP OAuth — preparação técnica (continuação)

- A branch de desenvolvimento recebeu helpers puros em `src/editorial-mcp-oauth-primitives.js` para aceitar exclusivamente os scopes de leitura `editorial:catalog:read` e `editorial:sync:read`, validar PKCE S256, comparar redirect URI exata registrada, validar resource HTTPS exato, gerar tokens opacos e armazenar apenas SHA-256, e interpretar Bearer tokens estritos.
- Testes adicionados em `test/editorial-mcp-oauth-primitives.test.js`, incluindo vetor conhecido RFC 7636, rejeição de PKCE plain, redirect URI divergente, HTTP externo, scopes de escrita e tokens malformados.
- Corrigida referência indefinida `env` em `test/editorial-mcp-auth.test.js` para `legacyEnv`.
- `package.json` inclui verificação sintática do novo módulo. Os testes ainda não foram executados nesta sessão; nenhuma alegação de aprovação.
- Revisão da versão: `package-lock.json` fixa `@modelcontextprotocol/sdk` 1.32.2. A API de autorização documentada na linha SDK v2/pacotes separados não deve ser presumida compatível. Confirmar exports reais antes de integrar helpers de servidor.
- Decisão de isolamento: cada concessão OAuth fica vinculada ao Blogger selecionado no consentimento. Se o usuário trocar o Blogger ativo, a concessão anterior não troca de blog automaticamente; é necessário novo consentimento.
- Os helpers são somente preparação de protocolo. O MCP permanece fail-closed; ainda não há Authorization Server funcional nem conexão OAuth pronta para clientes.
- Nenhuma migração foi aplicada, nenhuma credencial R2/OAuth foi configurada, nenhum deploy ou merge foi realizado.


## MCP OAuth — clientes e requisições de consentimento

- Confirmada a interface OAuth Server do SDK @modelcontextprotocol/sdk 1.32.2 no código upstream, incluindo provider, client store e handlers de autorização/token/registro/metadata. Ainda não conectada ao Express da aplicação.
- Implementado src/editorial-mcp-oauth-clients.js: armazenamento de clientes públicos DCR com validação estrita de redirect URI, fluxo authorization_code e sem client secrets.
- Testes adicionados em test/editorial-mcp-oauth-clients.test.js; ainda não executados nesta sessão.
- Criada migração 026_editorial_mcp_authorization_requests.sql: transações curtas de consentimento com hash do segredo e hash da sessão, associadas a user/client e Blogger opcional até a escolha explícita.
- A branch não oferece atualmente uma API inequívoca para obter o Blogger ativo persistido no fluxo de autorização. O desenho exige seleção explícita de um Blogger pertencente ao usuário durante o consentimento; nunca confiar em blog_id recebido sem ownership check.
- package.json inclui o novo módulo no comando check. Nenhuma dependência nova foi adicionada.
- Pendências: endpoints metadata/registration/authorize/token/revoke, tela de consentimento, consumo atômico de code, PKCE e resource validation no token exchange, refresh rotation/reuse detection, bearer verification e contexto do grant no MCP.
- MCP permanece fail-closed. Migrações 025 e 026 não foram aplicadas; sem deploy, merge ou alterações no banco de produção.

## MCP OAuth — persistência segura de consentimento

- Adicionado `src/editorial-mcp-oauth-consent.js` com store para criar e consultar requisições de consentimento vinculadas ao usuário, cliente OAuth e hash da sessão do navegador.
- A criação exige toggle externo ativo, PKCE S256, scopes read-only, resource HTTPS exato e redirect URI da allowlist do cliente. A transação opaca é armazenada somente como SHA-256.
- A aprovação consome a pendência e cria o authorization code hash na mesma instrução SQL; exige que o toggle continue ativo e que o Blogger escolhido pertença ao mesmo usuário. O código opaco só é retornado ao chamador.
- Testes adicionados em `test/editorial-mcp-oauth-consent.test.js`; incluído `node --check` do módulo em `npm run check`.
- **Ainda não é um fluxo OAuth utilizável:** não há endpoints HTTP nem interface de consentimento, troca de code por tokens, refresh rotation, revogação, validação bearer ou ferramentas MCP vinculadas ao grant. O MCP segue fail-closed.
- CI não retornou workflows nem status para o SHA consultado nesta verificação; testes não foram executados localmente. Migrations 025/026 não aplicadas; sem deploy ou merge.

## Correção de CI — tokenizer da arquitetura HTML

- A execução de CI do commit anterior falhou em `npm run check` antes de iniciar `npm test`: `src/editorial-html-architecture.js` continha uma expressão regular inválida na detecção de tags bloqueadas auto-fechadas.
- Corrigida a expressão para detectar corretamente `/>` com `/\\/\\s*>$/` no código JavaScript.
- Correção commitada na branch de desenvolvimento; a CI do novo commit foi iniciada e ainda precisa concluir. Não marcar o conjunto de testes como aprovado antes do resultado final.

## Correções após a primeira execução de testes OAuth

- A primeira CI após a correção sintática do tokenizer passou por `npm run check`, mas revelou testes inconsistentes e dois defeitos nos helpers recém-adicionados.
- Corrigido o regex de ID positivo no store de consentimento (escape duplicado).
- Ajustado `verifyEditorialMcpPkce` para retornar `false` quando challenge/método são inválidos, mantendo a função de validação explícita lançando erro para entradas inválidas.
- Atualizado o teste do endpoint MCP para refletir o comportamento deliberado atual: retorna 503 `editorial_mcp_not_configured` mesmo se as antigas credenciais globais estiverem definidas. O token global não reativa o serviço.
- A CI do commit com essas correções está em execução; não há confirmação de aprovação ainda. O teste `test/claude-editorial.test.js` também terminou com sinal de processo na execução anterior e precisa ser observado na nova rodada, sem presumir que seja resolvido pelos ajustes OAuth.

## Validação concluída — OAuth consent store e correções de testes

- No commit de código `d0b67579392f0154939ccd8e141da019fd4598cb`, a CI `Editorial Central CI` concluiu com sucesso: `npm run check` e `npm test`.
- Resultado reportado pelo runner Node: 344 testes descobertos, 341 aprovados, 0 falhas e 3 ignorados.
- A integração PostgreSQL de isolamento de tenant também concluiu com sucesso.
- Os workflows `Verified Database Export`, `Protected Export Validation`, `Docker Image Build` e `Dependency Security Audit` concluíram com sucesso nesse mesmo commit.
- As falhas anteriores foram corrigidas: regex de ID no consent store, retorno booleano de PKCE inválido, expectativa do teste para o MCP fail-closed e duas regexes inválidas no teste de slots de imagem.
- Isso valida a suíte automatizada da branch, não valida uma conexão real ChatGPT/Claude nem autoriza produção. OAuth HTTP completo e integração MCP request-scoped continuam pendentes.

## MCP OAuth — ciclo de tokens e endpoints incrementais

- Implementado `src/editorial-mcp-oauth-tokens.js`: troca de authorization code com PKCE S256 e uso único, access token TTL de 10 minutos, refresh token TTL de 30 dias, rotação de refresh, detecção de reutilização, validação por resource/scopes e revogação.
- Access e refresh tokens são opacos; somente hashes SHA-256 são persistidos. Access tokens e refresh tokens compartilham `family_id`, permitindo revogar somente a família comprometida.
- Migration 025 foi reconstruída e conferida após detectar corrupção na edição anterior. A tabela `editorial_mcp_access_tokens` inclui `family_id UUID NOT NULL` e mantém FK composta para ownership do Blogger. Migration continua não aplicada em produção.
- Dynamic Client Registration agora gera `client_id` UUID no servidor; `client_uri` exige HTTPS.
- Adicionados endpoints `POST /oauth/register`, `POST /oauth/token`, `POST /oauth/revoke` em `src/editorial-mcp-oauth-routes.js`, montados em `src/index.js` com rate limit 30/IP/minuto.
- Testes adicionados para token exchange, PKCE incorreto, refresh rotation/reuse, scope/resource e revogação; teste de schema confirma family_id.
- **Ainda não é conexão OAuth completa:** faltam `/oauth/authorize`, tela de consentimento e seleção de Blogger, discovery metadata, protected-resource metadata e integração do bearer token validado com o transporte MCP. `EDITORIAL_MCP_RESOURCE_URL` precisa ser configurado explicitamente antes de trocar tokens.
- CI para estes commits ainda não foi confirmada nesta verificação. Não aplicar migration, fazer deploy ou habilitar produção.

## CI — ciclo OAuth incremental validado

- Commit de código validado: `f57560e6a85f19e762f304c8fbcdda3ee20131cb`.
- `Editorial Central CI`: sucesso; `npm run check` e `npm test` concluídos. Runner reportou 351 testes, 348 aprovados, 0 falhas e 3 ignorados.
- `Legacy PostgreSQL Restore Integration`: sucesso.
- `Protected Export Validation`: sucesso.
- `Verified Database Export`: sucesso.
- `Docker Image Build`: sucesso.
- `Dependency Security Audit`: sucesso.
- Durante a validação foram corrigidos os fixtures dos testes de cliente OAuth, revogação por família e tokenização de scopes; a regex de scopes agora separa corretamente os scopes individuais.
- A migration 025 foi reconstruída e validada estaticamente pelo teste de schema, mas não foi aplicada. CI não equivale a teste de conexão OAuth real.

## MCP OAuth por requisição e ferramentas de Blogger único — implementação em desenvolvimento

- Criado `src/editorial-mcp-oauth-resource-auth.js`: valida Bearer token pelo token store, resource URL exata, usuário/cliente/blog vinculados, escopo read-only e preferência de conexões externas habilitada. O contexto `req.editorialMcpAuth` é imutável e não aceita identidade fornecida no body/query.
- Criado `src/editorial-mcp-oauth-server.js`: servidor MCP request-scoped com seis ferramentas read-only limitadas ao Blogger da concessão. Nenhuma ferramenta aceita `blog_id`; as consultas de posts e pages usam simultaneamente `user_id` e `blog_id`. O refresh consulta somente o ID Blogger da concessão.
- `src/index.js` agora monta `POST /mcp` com middleware OAuth Bearer antes do handler. O handler legado multi-blog não é mais o transporte montado nessa rota.
- Criado `src/editorial-mcp-oauth-metadata.js` e discovery HTTP para Authorization Server Metadata e Protected Resource Metadata, condicionados à configuração HTTPS de `EDITORIAL_MCP_RESOURCE_URL`.
- Testes novos cobrem o middleware, ferramentas permitidas/proibidas, isolamento por user/blog, discovery e montagem da rota.
- Em 11/12/2026, a CI Editorial Central do commit `5fad01f94d1d8aa5ac5aec7f8a50c11abf7727c8` passou por `npm run check` e `npm test`: 368 testes, 365 aprovados, 0 falhas e 3 ignorados. Protected Export Validation, Verified Database Export, Docker Image Build e Dependency Security Audit também passaram nesse SHA. A integração PostgreSQL por tenant ainda estava em execução na última consulta.
- Houve duas falhas transitórias anteriores nesta rodada: declaração duplicada de variável e teste unitário que importava o banco sem DATABASE_URL. Ambas foram corrigidas; a execução mais recente da suíte passou.
- **Ainda não liberado:** confirmar a conclusão de todos os workflows no commit final; validar compatibilidade do transporte com ChatGPT/Claude; fechar o comportamento de troca do Blogger ativo; configurar a resource URL no ambiente certo; testar fluxo OAuth ponta a ponta e conexões reais.
- Nenhuma migration 025/026 aplicada em produção, nenhum deploy ou merge. O PR #164 continua Draft.


## Posição do CSS específico por artigo/página — implementação em desenvolvimento

- O CSS global compartilhado continua separado e deve ser instalado uma única vez no tema Blogger.
- A tela de criação oferece CSS adicional opcional por artigo/página, fora do prompt Claude, com posições `start`, `below_hero` e `final`; o padrão é `final`.
- Migration 028 persiste `custom_css_position` com CHECK e default `final`. A preferência também é armazenada nos snapshots de versão.
- O servidor valida posição e CSS escopado a `[data-editorial-root]`; a exportação incorpora o CSS específico no HTML e mantém CSS/JS globais em arquivos separados.
- `below_hero` só funciona com figura Hero explicitamente marcada; ausência de Hero retorna erro 409 claro, sem fallback silencioso.
- A prévia segura agora recebe `customCss` e `customCssPosition` no endpoint de validação e aplica o CSS específico ao HTML renderizado na mesma posição escolhida (`start`, `below_hero` ou `final`), usando o mesmo helper de exportação. CSS global e tokens continuam no head da prévia; JavaScript não é enviado ao iframe nem executado. `below_hero` retorna HTTP 409 se não houver Hero marcado; CSS inválido retorna 422. O HTML de prévia e o HTML exportado usam o mesmo posicionamento, sem duplicar o CSS no rascunho salvo. Nenhuma publicação automática.
- Validação concluída no commit `128c13885b9dd013b094e54c218ad5b772deb50a`, CI run `48794855201`: `npm run check` passou; `npm test` = 388 testes, 385 aprovados, 0 falhas e 3 ignorados; integração PostgreSQL tenant = 1 aprovado, 0 falhas. A integração aplica todas as migrations em schema isolado e confirmou `custom_css_position` com default `final` e NOT NULL. O workflow Editorial Central CI concluiu com sucesso. A migration 028 foi incluída no branch, aplicada somente no banco efêmero de CI e não foi aplicada em produção.
## Auditoria de seleção Blogger e sincronização MCP — 11/12/2026

- Confirmado no head de desenvolvimento: consentimento OAuth vincula a concessão a um único `blog_id`, com ownership validado; porém não há nesta branch estado persistido inequívoco do Blogger atualmente selecionado pela Central Editorial, nem endpoint de seleção. `GET /blogs` apenas lista/sincroniza blogs Google.
- O branch padrão contém referência a `blogs.is_active`, mas essa coluna não consta da migration inicial nem das migrations 025/026 do branch de desenvolvimento. Não assumir que a coluna existe nem portar a consulta isolada.
- Confirmado `src/blogger-sync.js`: retorno de `syncBlog` inclui `total_blogs`, `successful_blogs`, `failed_blogs`, `results[]`, com `status: 'success'` por Blogger. A verificação `syncComplete` do servidor MCP corresponde ao contrato real.
- Confirmado que `sync_runs` armazena e a ferramenta consulta `status`, `started_at`, `finished_at`, `posts_seen`, `pages_seen`, `error_message`.
- Próxima implementação obrigatória: persistir Blogger selecionado por usuário, endpoint seguro de seleção, integração com a tela de criação e validação de token que exige concessão.blog_id = selected_blog_id atual; divergência deve exigir nova autorização, nunca trocar silenciosamente o blog do token.
- Não foram aplicadas migrations, nem feito merge/deploy/alteração em produção. A conexão MCP continua não liberada para clientes externos.


## Blogger selecionado persistente — implementação em desenvolvimento

- Criada migration 027 com tabela `editorial_selected_blogs`, uma seleção por usuário e FK composta que impede vincular blog de outra conta.
- `GET /api/blogs` devolve a seleção salva; `PUT /api/blogs/selected` exige sessão + CSRF e verifica ownership.
- A mudança de Blogger revoga access/refresh tokens dos outros blogs. O resource server também compara o blog do token com o blog selecionado em cada chamada. A troca de volta não restaura grants antigos.
- A tela Criação com Claude restaura a seleção persistida; qualquer mudança é salva no servidor antes de continuar. A tela OAuth só permite aprovar o Blogger atualmente selecionado e revalida isso no POST.
- Teste estático novo cobre migration, ownership/CSRF, revogação, validação de token, consentimento e UI.
- Migration 027 ainda não aplicada em produção. Nenhum merge, deploy, migração de produção ou conexão externa foi feito.


### Endurecimento adicional da seleção ativa

- A rotação de refresh token agora exige que a seleção atual ainda corresponda ao Blogger do grant e que o opt-in externo permaneça ligado; divergência revoga a família inteira.
- A troca de authorization code para tokens revalida seleção e opt-in dentro da própria instrução SQL que consome o código, evitando emitir tokens para uma autorização que ficou obsoleta durante o consentimento.
- Desativar “Permitir conexão de plataformas de IA” revoga access e refresh tokens existentes, além de bloquear novas validações. Reativar o toggle exige uma nova autorização.
- A listagem de conexões OAuth considera tanto access tokens quanto refresh tokens ativos. Assim, uma plataforma continua visível e revogável nas configurações mesmo quando o access token de 10 minutos expirou, mas o refresh token de 30 dias ainda permite renovar a sessão.

### Monitoramento automático do feed — seleção única e isolamento por conta

- `refreshBloggerCatalog(userId)` agora resolve `editorial_selected_blogs` e sincroniza somente o Blogger salvo; se não houver seleção, retorna `selected_blog_required` sem executar sincronização ampla.
- `runEnabledFeedChecks` faz JOIN obrigatório com `editorial_selected_blogs`; mesmo a ação manual de sincronizar todos os catálogos não executa análise de monitoramento nos blogs não selecionados.
- O endpoint interno agendado `POST /internal/editorial-sync` usa segredo dedicado `EDITORIAL_SYNC_TOKEN`, comparação em tempo constante via hash, e não depende do legado `MCP_EDITORIAL_TOKEN` / `MCP_EDITORIAL_USER_ID`.
- O endpoint encontra apenas contas com Blogger selecionado, credencial Blogger existente e evento de monitoramento mais recente igual a `feed_monitoring_enabled`; processa contas sequencialmente e retorna somente totais agregados, sem IDs de usuários.
- Testes estáticos adicionados para seleção única, bloqueio sem seleção, autenticação dedicada e filtro de monitoramento ligado.
- A migration 027 continua necessária em produção. O endpoint responderá indisponibilidade enquanto a tabela não existir; nenhuma migration ou implantação foi executada.
- Configuração pendente antes de ativar o agendamento: cadastrar no Render o segredo `EDITORIAL_SYNC_TOKEN` com exatamente o mesmo valor já configurado como secret no Worker Cloudflare. O segredo não deve ser colocado no GitHub, no código, em logs ou no navegador. A configuração não foi alterada nesta etapa.
- Os endpoints de sincronização manual (`/blogs/:blogId/sync` e `/blogs/sync-all`) também foram alinhados: ambos passam pelo resolvedor do Blogger selecionado; pedido para outro blog retorna HTTP 409 e não sincroniza esse catálogo.
- Corrigida a ordem das dependências SQL: a migration 025 cria o índice único composto `blogs(id,user_id)` antes das FKs OAuth; a 027 mantém a criação idempotente para a seleção persistida. Teste dedicado protege a ordem.


## Uploads Hero e imagem intermediária — interface preparada, envio ainda bloqueado

- A tela de criação agora apresenta duas áreas independentes: `heroImageFile`/`heroImageAlt` e `inlineImageFile`/`inlineImageAlt`. Cada uma tem estado próprio e aceita na seleção somente JPG/JPEG, PNG e WebP até 10 MB.
- A interface consulta `GET /api/editorial/media/readiness` com sessão autenticada e não habilita controles enquanto schema, configuração R2, decoder, endpoint de upload e URL HTTPS durável não estiverem todos confirmados.
- A validação no navegador é apenas orientação inicial; a validação definitiva precisa ocorrer no servidor por bytes/MIME real, decodificação e limites de dimensões/tamanho. Nenhum URL ou sucesso de upload é criado nesta fase.
- Confirmado no `package.json` e `package-lock.json`: não há decoder de imagem (`sharp`, `jimp`, `pngjs`, `jpeg-js` ou equivalente). Não foi adicionada dependência sem poder atualizar e validar o lockfile e os binários no ambiente Node 22.
- A migration 024 permanece pendente em produção; bucket R2, credenciais e domínio HTTPS customizado continuam sem configuração. O endpoint de upload real ainda não existe e o readiness permanece `ready:false`.
- Teste estático cobre a separação dos dois campos, restrição de formatos/tamanho e bloqueio até todos os requisitos estarem prontos. Não houve upload real, URL pública, alteração de storage, migration, merge ou deploy.


## Upload seguro de mídia — endpoint e integração de exportação implementados na branch de desenvolvimento

- Foi implementado `POST /api/editorial/media/upload`, com sessão autenticada, CSRF, seleção persistida do Blogger, validação de ownership do rascunho e multipart em memória limitado a 10 MB/um arquivo.
- O servidor ignora MIME/extensão declarados pelo cliente: confere assinatura binária JPEG/PNG/WebP, exige decodificação real com Sharp, valida formato/dimensões/pixels e força leitura dos pixels antes do upload. Sem Sharp, o endpoint retorna 503 e o readiness informa bloqueio; não há fallback permissivo.
- O objeto usa chave aleatória por usuário/blog, PUT assinado no R2, URL HTTPS do domínio customizado configurado e metadados no banco. Se a persistência falhar após PUT, tenta remover o objeto remoto.
- A migration 029 adiciona `slot_confirmed`, exigindo confirmação explícita do usuário para usar um candidato de posição intermediária. A interface só permite envio após salvar o rascunho, preencher ALT e, para imagem intermediária, confirmar a posição.
- O pacote de exportação recupera o último asset pronto de cada slot do mesmo usuário/blog/rascunho e reconstrói o HTML pela arquitetura fixada. Se o slot estrutural não puder ser resolvido sem ambiguidade, a exportação é bloqueada com erro explícito.
- Bloqueio restante: Sharp não está no `package.json`/`package-lock.json`; a tentativa de consultar o registry npm expirou nesta sessão. Não alterei o lockfile manualmente nem declarei o decodificador pronto. R2, domínio customizado e migrations 024/029 também continuam pendentes de configuração/aprovação. O readiness permanece `ready:false` até tudo estar instalado e configurado.
- Testes estáticos foram adicionados para autenticação, CSRF, limite multipart, assinatura/decode, ownership do Blogger, limpeza de objeto, confirmação do slot e integração com exportação. CI ainda precisa executar e passar; não houve upload real, merge, deploy ou alteração de produção.

- Revisão adicional: o endpoint agora exige `draftId` válido em toda solicitação, evitando uploads órfãos; a imagem é decodificada, tem orientação aplicada e é reencodificada no formato detectado antes do PUT, removendo metadados EXIF/IPTC/XMP. Arquivos animados são recusados explicitamente; tamanho final reencodificado também é limitado a 10 MB.
- Os testes estáticos foram ampliados para cobrir sanitização, recusa de animação e vínculo obrigatório ao rascunho. A instalação do Sharp, execução local/CI e upload de ponta a ponta ainda não foram possíveis nesta sessão.

- Também foi implementado `DELETE /api/editorial/media/assets/:assetId`, protegido por sessão/CSRF e filtro de proprietário. A exclusão marca o asset como `deleting`, remove o objeto remoto assinado e só então apaga os metadados; em falha, tenta restaurar o estado `ready`. A interface apresenta ação explícita de remoção para permitir substituição independente de Hero e imagem intermediária.


### Revisão de isolamento e recuperação de exclusão — 11/12/2026

- A exclusão de assets agora exige que o registro pertença ao usuário autenticado e ao Blogger atualmente selecionado (tabela editorial_selected_blogs); a remoção final também filtra por usuário, Blogger e ID.
- O estado ready só é restaurado se a exclusão remota ainda não tiver sido concluída. Se o objeto R2 já foi removido e a exclusão do registro no banco falhar, o asset permanece deleting e a API informa que é necessária reconciliação; não declara o arquivo disponível incorretamente.
- Ao trocar o Blogger na interface, o contexto do rascunho anterior é sempre invalidado, mesmo quando não há prompt ou resposta preenchida. Isso impede que um ID de rascunho antigo permaneça associado visualmente ao Blogger novo.
- Testes estáticos atualizados para essas regras. A execução da suíte e CI ainda não foi confirmada nesta revisão.


### Dependência do decodificador e geração reproduzível do lockfile — 11/12/2026

- Adicionada a dependência direta `sharp` fixada em `0.35.6`, compatível com o requisito Node.js >=20.9 e, portanto, com o runtime Node.js 22 do projeto. A versão e os requisitos de runtime foram conferidos na página oficial do pacote e na documentação de instalação.
- Não foi editado `package-lock.json` manualmente. Foi criado o workflow `.github/workflows/editorial-media-dependency.yml` para gerar o lockfile com npm em runner Node 22, instalar com `npm ci`, executar `npm run check` e `npm test`, e só então gravar o lockfile gerado na branch de desenvolvimento.
- O workflow pode ser iniciado por push de alterações nos manifests ou manualmente pela aba Actions. A execução ainda não foi observada nesta revisão; até a conclusão do workflow, o lockfile não deve ser considerado sincronizado e Sharp não deve ser considerado operacional.
- A configuração R2 exige estas variáveis no serviço da aplicação: `EDITORIAL_MEDIA_R2_ACCOUNT_ID`, `EDITORIAL_MEDIA_R2_BUCKET`, `EDITORIAL_MEDIA_R2_ACCESS_KEY_ID`, `EDITORIAL_MEDIA_R2_SECRET_ACCESS_KEY` e `EDITORIAL_MEDIA_PUBLIC_BASE_URL`. O domínio público deve ser HTTPS customizado, não `r2.dev` nem endpoint de API. Nenhum valor foi configurado e nenhum segredo foi solicitado ou gravado.
- Para preservar o requisito de custo zero, não foram criados bucket, domínio, credenciais, storage ou serviços. O uso do R2 é tarifado por consumo e a camada da aplicação não consegue garantir ausência de cobrança só por limitar o tamanho de cada imagem; é necessário confirmar orçamento, limites de operações e uso total da conta antes da ativação.

- Como a branch de desenvolvimento não é a branch padrão do repositório (`main`), a definição `workflow_dispatch` também foi adicionada à branch padrão apenas como ferramenta de CI. O workflow manual faz checkout explícito da branch de desenvolvimento, testa essa branch e só grava o `package-lock.json` nela após sucesso. Isso não altera código de produção nem executa deploy.


### Verificação de dependência e decoder Sharp — 11/12/2026

- `sharp@0.35.6` foi adicionado como dependência direta e o `package-lock.json` foi gerado pelo npm em runner Node.js 22; o arquivo contém `node_modules/sharp` e suas dependências nativas opcionais. Não houve edição manual do lockfile.
- Workflow `Resolve editorial media dependency lockfile`, execução GitHub Actions `48800842804`: sucesso. `npm ci`, `npm run check` e `npm test` concluíram com sucesso — 396 testes, 393 passaram, 0 falharam, 3 ignorados.
- Adicionado teste runtime que importa o módulo Sharp nativo, cria um PNG em memória, decodifica e re-encoda o arquivo. O teste passou na execução `48801016120`.
- Workflow de verificação ampliado com integração PostgreSQL de isolamento por tenant. Execução `48801016120` concluiu com sucesso: suíte geral com 397 testes, 394 passaram, 0 falharam, 3 ignorados; integração PostgreSQL 1 passou, 0 falharam.
- A validação confirma instalação e funcionamento básico do decoder no runner Linux do GitHub Actions. Não comprova instalação no Render, pois não houve deploy.
- O código do endpoint multipart, sanitização, vinculação ao draft e exclusão segura está na branch, mas readiness permanece fechada até que migrations 024 e 029 estejam aplicadas no banco alvo e R2 + domínio HTTPS personalizado estejam configurados.
- Não existe ainda limite agregado de armazenamento/operações que garanta ausência de cobrança no R2. Não ativar R2 até definir e aplicar limites compatíveis com o consumo total da conta; limite de 10 MB por arquivo não garante custo zero.
- Nenhuma migration de produção, configuração de bucket/credenciais, deploy, merge ou publicação Blogger foi realizada.


## Retificação de estado — upload de mídia (11/12/2026)

Este bloco é a referência mais recente para as seções antigas deste documento que ainda descrevem upload como inexistente. As seções históricas acima foram mantidas para preservar o histórico, mas não representam o estado atual do código.

- Implementados na branch de desenvolvimento: `GET /api/editorial/media/readiness`, `POST /api/editorial/media/upload` e `DELETE /api/editorial/media/assets/:assetId`.
- Upload exige sessão autenticada, CSRF, Blogger atualmente selecionado, rascunho pertencente ao mesmo usuário/blog, ALT e arquivo. Limite por arquivo: 10 MiB. Aceita JPEG, PNG e WebP detectados por assinatura; Sharp decodifica e regrava a imagem antes do armazenamento.
- O backend gera chave aleatória por usuário/blog, assina PUT/DELETE S3-compatible para R2 e só registra metadados após PUT bem-sucedido. Falha no INSERT tenta remover o objeto remoto. Exclusão mantém estado `deleting` se o objeto remoto foi removido mas a reconciliação no banco falhou.
- Hero e imagem inline são slots independentes. Inline exige confirmação explícita. A migration 029 adiciona `slot_confirmed`.
- A prontidão continua deliberadamente `ready:false` enquanto faltarem migrations 024/029, configuração R2 e domínio HTTPS público. O código não declara upload operacional sem esses requisitos.
- Configuração esperada: `EDITORIAL_MEDIA_R2_ACCOUNT_ID`, `EDITORIAL_MEDIA_R2_BUCKET`, `EDITORIAL_MEDIA_R2_ACCESS_KEY_ID`, `EDITORIAL_MEDIA_R2_SECRET_ACCESS_KEY`, `EDITORIAL_MEDIA_PUBLIC_BASE_URL`. Não registrar valores secretos neste documento.
- **Ainda não implementado:** quota agregada de armazenamento/operações, limites de consumo do bucket em nível de conta Cloudflare, alerta/pausa antes de exceder a franquia, nem teste ponta a ponta tablet → R2 → URL HTTPS → banco → prévia/exportação. O limite de 10 MiB por arquivo não evita cobrança por volume ou operações.
- Dockerfile usa Node 22; o serviço Render de produção consultado está no plano Free, usa Docker e acompanha a branch `feat/editorial-central-nine-blogs`, não a branch de desenvolvimento. Nenhum deploy foi iniciado.
- CI do commit `8f9f85115811a01d28ef1169c7dcc441f61e8ed5`: Editorial Central CI (push) e, no evento pull_request, Editorial Central CI, Verified Database Export, Protected Export Validation, Legacy PostgreSQL Restore Integration, Dependency Security Audit e Docker Image Build concluíram com sucesso. Isso confirma os workflows desse commit, não um teste de upload real em produção.
- Migrations 024 e 029 permanecem sem aplicação em produção. Nenhum bucket/domínio/segredo foi criado ou configurado.

## R2 — limite de custo e política de ativação

A franquia pública consultada em 11/12/2026 para R2 Standard é 10 GB-mês, 1 milhão de operações Classe A e 10 milhões Classe B por mês; egress é gratuito. O uso acima da franquia é cobrado. A Cloudflare anunciou que novos contratos pay-as-you-go a partir de 01/01/2027 terão armazenamento Standard a US$ 0,0185/GB-mês. A franquia é da conta, não exclusiva deste aplicativo.

Consequentemente, não existe garantia de custo zero apenas com quota local do aplicativo: outros buckets/projetos na mesma conta podem consumir a franquia, e leituras públicas de imagens também contam como operações. Antes de ativar R2, é necessário conhecer o consumo total da conta, implementar orçamento/limites e um mecanismo de pausa fail-closed; se não houver medição confiável da conta inteira, manter o upload desativado.
