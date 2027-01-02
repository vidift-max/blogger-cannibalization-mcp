# Continuidade — rodada de correções de migrações
Data: 2027-01-01
Branch: `integration/layout-camera-foundation`

## Trabalho concluído nesta rodada
1. Reexaminada a lista real de arquivos SQL: existem 038, 039 e 041–050. Não existe 040. O executor `src/db.js` ordena e executa os nomes de arquivos existentes e registra cada filename; não exige sequência numérica sem lacunas. Nenhuma migração 040 foi inventada.
2. Identificada falha no status de prontidão: `src/migration-control.js` e `public/settings.js` só acompanhavam as migrações até 037 e poderiam sinalizar estrutura atualizada enquanto 038–050 ainda estivessem pendentes.
3. Atualizado `src/migration-control.js` para calcular `advancedMigrationsReady` e devolver `pendingAdvancedMigrationFiles` usando o plano real do executor.
4. Atualizado `public/settings.js` para bloquear o estado “Estrutura atualizada” enquanto as migrações avançadas estiverem pendentes e mostrar a lista de arquivos pendentes.
5. Adicionado teste de regressão em `test/migration-control-ui.test.js`, garantindo que a interface reconheça 038–039 e 041–050, mas não libere essas migrações para execução automática.
6. Adicionado teste PostgreSQL isolado `test/guided-capture-base-migrations-postgres.test.js` para executar 038–039 e verificar propriedade por tenant, restrição do object key, vault e progresso.
7. Adicionado teste PostgreSQL isolado `test/editorial-knowledge-adsense-migrations-postgres.test.js` para executar 047–048 e verificar conhecimento aprovado, escopo AdSense somente leitura, consentimento coletivo separado e coorte mínima de cinco.
8. Incluídos os dois novos testes PostgreSQL no workflow `.github/workflows/legacy-restore-integration.yml`.
9. Preservado o bloqueio de execução: a allowlist do endpoint controlado continua limitada a 034–037. As migrações 038–050 não podem ser aplicadas pela interface antes de revisão e teste.
10. Nenhuma alteração foi aplicada ao Neon principal, nenhum deploy foi disparado e nenhum conteúdo Blogger foi escrito.

## Arquivos alterados
- `src/migration-control.js`
- `public/settings.js`
- `test/migration-control-ui.test.js`
- `test/guided-capture-base-migrations-postgres.test.js` (novo)
- `test/editorial-knowledge-adsense-migrations-postgres.test.js` (novo)
- `.github/workflows/legacy-restore-integration.yml`

## Limitações e validação
- A API de status e os arquivos foram conferidos após os commits.
- O GitHub não apresentou novos checks associados ao HEAD mais recente durante esta rodada; os checks anteriores de 69cb77 não validam as alterações desta rodada.
- Os testes PostgreSQL novos foram adicionados ao workflow, mas ainda não há execução confirmada deles. Não declarar aprovados até o CI executá-los.
- O teste 041–046/050 existente continua no workflow legado; o teste 049 existente continua com variável PostgreSQL própria.
- O endpoint de aplicação de migrações continua bloqueando 038–050. A próxima etapa é obter execução verde dos testes, revisar dependências completas e só então preparar um plano controlado por ambiente isolado.
