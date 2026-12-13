# Auditoria de isolamento SaaS — reconciliação em andamento

Data: 2026-12-13
Branch de trabalho: `security/tenant-hardening-reconciled`
Base: `feat/editorial-central-nine-blogs`

## O que foi confirmado

- A linha de produção já usa as migrações 022–033 para arquitetura editorial, OAuth MCP, Blogger selecionado, fila de correções, perfil global e estado dos problemas. A numeração 022–025 da antiga PR de isolamento/planos não pode ser aplicada diretamente.
- A migração 027 já impõe um único Blogger selecionado por usuário e FK composta para impedir selecionar blog de outro usuário.
- As migrações 025–026 e o código OAuth atual implementam clientes, autorização explícita, PKCE e tokens de acesso/refresh armazenados por hash, vinculados ao usuário e ao Blogger selecionado.
- O processador de correções automáticas já limita a 10 trabalhos por execução e usa `FOR UPDATE SKIP LOCKED`; cada proposta continua vinculada à aprovação individual e às verificações do conteúdo original.
- A exportação de dados ainda usa `MIGRATION_ALLOWED_USER_ID` para autorizar uma única conta. Não é exportação SaaS self-service; manter esse bloqueio até desenhar e testar a política por usuário.
- O código de planos da PR antiga é apenas fundação de tabelas. Não há integração de cobrança/checkout/webhooks verificada. Não ativar nem anunciar planos pagos.
- O estado real das migrações no Neon e as configurações secretas do Render não foram consultados nesta tarefa.

## Alteração incluída nesta branch

O endpoint de sincronização editorial agendada agora processa no máximo cinco contas por execução. A seleção usa a última tentativa registrada por usuário/blog, com os nunca processados primeiro. A tentativa é gravada antes da chamada ao Blogger, inclusive quando falha, para evitar que uma conta com erro bloqueie permanentemente as demais. O endpoint informa quantas contas processou e o limite aplicado.

Foi ampliado o teste de contrato do agendador para exigir o limite, a ordenação justa e o registro de tentativas.

## Pendências que bloqueiam declarar isolamento SaaS completo

1. Reescrever a migração de FKs compostas da antiga PR como migração 034+, após inventário de todas as tabelas/relacionamentos presentes no schema atual.
2. Incluir as tabelas recentes de OAuth, mídia, arquitetura por blog, fila de correções, perfis e estados editoriais na matriz de ownership.
3. Adicionar testes PostgreSQL que tentem deliberadamente cruzar usuários em cada relação e comprovem rejeição pelo banco.
4. Auditar todos os endpoints, downloads, jobs, logs e caches para confirmar escopo por sessão + usuário + Blogger selecionado.
5. Evoluir exportação self-service apenas depois de definir autorização por sessão, escopo, exclusão de segredos e restauração compatível.
6. Implementar quotas reais por usuário no servidor antes de mostrar limites como garantidos.
7. Manter billing desativado até integração e validação separadas.
8. Executar CI completo e teste PostgreSQL/restore com schema isolado; só então considerar merge e deploy.

## Limites operacionais

- Não executar migrações no Neon nesta branch.
- Não alterar posts, páginas, tema ou configurações do Blogger.
- Não publicar correções editoriais.
- Não ativar cobrança nem exigir plano pago.
- Não mesclar nem fazer deploy antes de CI e testes de banco passarem.

## Critério de conclusão

Só declarar isolamento SaaS concluído quando os testes multiusuário e de restauração passarem no schema atual, todos os acessos estiverem escopados, as migrações estiverem validadas no banco de teste e o deploy for verificado separadamente.