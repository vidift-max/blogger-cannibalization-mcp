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

## Rodada atual — migração 034 em revisão

Foi criada nesta branch a migração aditiva `034_tenant_ownership_constraints.sql`. Ela acrescenta vínculos compostos de propriedade para as tabelas legadas e atuais que guardam simultaneamente usuário e Blogger, incluindo catálogo de artigos/páginas, backups de artigos/páginas, histórico de auditoria, Search Console, GA4, PageSpeed, recuperação de indexação, rascunhos, sessões de pesquisa e lotes de correção.

A migração também:
- associa cada item de lote de correção ao usuário e Blogger do lote, usando um trigger para preencher esses campos em novas gravações;
- valida a relação do item com o artigo e com a proposta antes de permitir a gravação;
- vincula versões de rascunho e referências de arquitetura/biblioteca ao mesmo usuário e Blogger;
- falha sem reatribuir dados caso encontre relações incompatíveis.

O teste PostgreSQL foi ampliado para verificar a presença das novas FKs e tentar gravações cruzadas entre duas contas. O teste também cobre artigos, páginas, backups, lotes, sincronização, GA4, recuperação de indexação e sessões editoriais.

**Estado:** migração e testes estão em uma PR de revisão. A CI precisa concluir com sucesso antes de considerar a alteração pronta. Nada foi aplicado no Neon. A migração exige backup, inspeção dos dados existentes e aprovação operacional separada antes de qualquer aplicação em produção.

## Pendências que ainda bloqueiam declarar isolamento SaaS completo

1. Aguardar e corrigir todos os resultados da CI da PR #190, incluindo o teste PostgreSQL que aplica a sequência completa de migrações em schema isolado.
2. Revisar sistematicamente todas as rotas de leitura e escrita de `src/routes.js`, `src/search-console.js`, `src/indexing-recovery.js`, `src/pagespeed-routes.js`, exportação e endpoints OAuth para garantir que a identidade venha exclusivamente da sessão autenticada e que IDs enviados pelo navegador sejam revalidados contra o proprietário.
3. Verificar caches, logs, arquivos, objetos de mídia, jobs e processos agendados quanto a chaves de escopo por usuário e Blogger.
4. Validar a migração 034 contra uma cópia/backup consistente do banco de produção; resolver qualquer linha órfã ou relação inconsistente sem reatribuição automática.
5. Só depois de backup, revisão, testes e aprovação explícita, planejar a aplicação da migração no Neon.
6. Fazer teste funcional com duas contas reais de teste, sem dados de clientes, incluindo tentativas de acesso por ID/URL, exportação, downloads, sessões e troca de Blogger.
7. Confirmar a versão implantada e executar smoke tests no Render.

Não declarar isolamento completo até todos os itens acima terem evidência registrada.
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