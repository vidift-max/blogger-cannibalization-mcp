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

Implementar OAuth 2.1 Authorization Code + PKCE S256 para o servidor MCP, seguindo a especificação MCP Authorization e requisitos de clientes suportados:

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
- Em cada chamada, consultar o Blogger ativo salvo na conta autenticada e confirmar que pertence ao mesmo user_id.
- As ferramentas MCP não listam nem pesquisam todos os blogs da conta. Não expor ferramenta `list_blogs` no escopo de IA.
- Todas as consultas exigem `user_id` e `active_blog_id` no backend; as tabelas/joins confirmam ambos.
- Se não houver Blogger ativo, monitoramento desativado, autorização Blogger expirada ou sincronização incompleta, responder com estado explícito e não retornar conteúdo de outro blog.
- Se o usuário trocar o Blogger ativo na aplicação, as próximas chamadas passam a usar o novo Blogger ativo, sem permitir que a IA escolha um ID arbitrário.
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
