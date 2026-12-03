# Plano de implementação — Central profissional de Backup e Recuperação

## Objetivo

Entregar uma experiência administrativa simples, em português e utilizável em tablet Android, para criar, validar e restaurar backups com segurança. A implementação será incremental e não altera dados de produção durante desenvolvimento e testes.

## Estado inicial confirmado

- A exportação atual produz ZIP lógico JSON (manifesto, checksums, tabelas do schema `public`, inventário do schema e artigos/páginas retornados pela API Blogger).
- A exportação não é `pg_dump` e não pode ser usada com `pg_restore`.
- O painel atual permite baixar o ZIP; a restauração existente é um script CLI, não uma função disponível no painel.
- O ZIP inclui a tabela `oauth_tokens` com valores criptografados. A chave `TOKEN_ENCRYPTION_KEY` é externa ao ZIP e precisa de procedimento separado de recuperação.
- Sessões antigas não devem ser restauradas.
- A API Blogger usada atualmente exporta artigos e páginas. Comentários, tema, configurações e mídia não serão anunciados como cobertos sem implementação e teste específicos.
- A coleta do PostgreSQL e a coleta Blogger são sequenciais, não um snapshot atômico entre os dois sistemas.
- O progresso em memória é local à instância do serviço; em múltiplas instâncias pode não ser compartilhado.

## Regras de segurança não negociáveis

1. Desenvolver em branch separada; não escrever na branch de produção.
2. Não executar restauração contra produção durante desenvolvimento.
3. Validar autenticação administrativa, CSRF e propriedade do backup em todas as rotas.
4. Limitar tamanho comprimido/descomprimido e quantidade de entradas; validar a leitura sequencial e manter os limites de memória explícitos. Um limite rígido de tempo de processamento ainda precisa ser avaliado.
5. Rejeitar caminhos absolutos, traversal, links simbólicos, entradas duplicadas, checksums ausentes/divergentes e versões não suportadas.
6. Fazer validação completa antes de qualquer escrita; simulação/dry-run como padrão.
7. A primeira versão web de restauração deve operar somente em ambiente isolado de teste/recuperação. Nenhum botão de restauração para produção nesta etapa.
8. Nunca incluir chave de criptografia, segredo OAuth ou credenciais no ZIP, no Git ou em mensagens.
9. Não restaurar sessões antigas. Validar se a chave de criptografia disponível consegue descriptografar tokens antes de oferecer recuperação desses tokens.
10. Não adicionar serviços pagos, armazenamento externo ou infraestrutura adicional sem autorização expressa.

## Plano em 10 rodadas

### Rodada 1 — Inventário e baseline
Conferir rotas, autenticação, exportador, manifesto, validador, script de restauração, interface e testes. Registrar hashes/refs e limitações. **Concluída nesta branch.**

### Rodada 2 — Contrato do backup
Formalizar versão do manifesto, capacidades reais, metadados de consistência, inventário e resultado por fonte. Definir estados claros: completo, incompleto, inválido e compatibilidade parcial.

### Rodada 3 — Validador independente
Fortalecer validação estrutural e semântica: JSON Blogger, cobertura dos arquivos, contagens, tipos, nulabilidade, integridade referencial e limites anti-ZIP-bomb. Testes com arquivos malformados e fixtures válidas.

### Rodada 4 — Interface central
Criar painel responsivo com cartões: Criar backup, Validar arquivo, Histórico/relatório e Restaurar em ambiente isolado. Textos claros e estados acessíveis em telas pequenas.

### Rodada 5 — Criação e verificação do backup
Mostrar progresso confiável, resultado por blog/tabela, integridade final e relatório. Não apresentar transferência do navegador como prova de integridade do arquivo salvo; disponibilizar validação pós-download.

### Rodada 6 — Recepção segura do ZIP no painel
Implementar upload em streaming ou fluxo limitado, sem armazenamento público. Aplicar autenticação, CSRF, limites de bytes, limpeza garantida e proteção contra concorrência.

### Rodada 7 — Simulação de restauração
Disponibilizar apenas validação e dry-run em banco isolado, verificando schema, constraints, tipos, nulabilidade, FKs, sequências e contagens antes de qualquer escrita.

### Rodada 8 — Restauração isolada transacional
Executar restauração somente em banco explicitamente isolado, em transação, com rollback em falha, sem sessões antigas. Verificar contagens e hashes pós-restauração.

### Rodada 9 — Testes de ponta a ponta e documentação
Testar ZIP real e fixtures, falhas de rede/upload, arquivos grandes, concorrência, autenticação, CSRF, autorização e restauração isolada. Documentar procedimento de preservação da chave de criptografia.

### Rodada 10 — Revisão final e decisão de publicação
Revisar diff, CI, riscos e custos. Abrir PR para revisão. Só publicar em produção após aprovação explícita; qualquer restauração de produção será um projeto separado com confirmação específica.

## Critérios de conclusão

- Usuário consegue usar o painel no tablet sem terminal/PC.
- Nenhuma operação destrutiva é executada por padrão.
- Backup inválido/incompleto nunca aparece como recuperável.
- O relatório informa exatamente o que foi incluído e o que ficou de fora.
- Restauração isolada foi testada de ponta a ponta antes de qualquer promessa de recuperação.
- Nenhuma nova cobrança ou serviço pago é introduzido.

## Progresso adicional — rodadas 5 a 7
- **Rodada 5:** validação reforçada de caminhos permitidos no ZIP e cobertura entre tabelas exportadas e inventário do schema.
- **Rodada 6:** testes de segurança para path traversal e tabela fora do inventário.
- **Rodada 7:** painel administrativo refinado para uso em tablet, sem habilitar ações de restauração que ainda não estejam implementadas.

## Progresso — reforço da restauração isolada
- O script de restauração não usa mais o pool padrão do aplicativo: exige `RESTORE_DATABASE_URL` dedicado.
- A conexão de destino é comparada com `DATABASE_URL` pela identidade host/porta/banco, sem considerar o usuário da conexão; a mesma base é bloqueada mesmo que usuário ou senha sejam diferentes.
- O nome do banco precisa identificar claramente um ambiente `restore`, `test`, `sandbox` ou `recovery`, com confirmação exata do nome e confirmação explícita de banco descartável.
- Antes de executar a migração, o script verifica se o schema `public` não contém tabelas, views, materialized views, sequências ou foreign tables. Se encontrar qualquer objeto, interrompe sem migrar.
- A migração agora é executada pela própria conexão isolada, nunca pelo pool geral da aplicação.
- O reinício de sequências usa `ALTER SEQUENCE ... RESTART`, que participa da transação de restauração.
- Foram adicionados testes para conexão igual à produção, URL dedicada ausente, nome não isolado, confirmação incorreta e ausência de confirmação de banco vazio.
- **Limite:** o painel não oferece restauração. A execução de recuperação permanece fora do painel e restrita a banco isolado.

## Rodada de transação e dry-run
- A inspeção do banco isolado e a execução da migração ocorrem dentro da mesma transação que controla a restauração.
- O modo padrão faz rollback também da migração/schema temporário.
- A execução confirmada mantém migração, inserções, ajuste transacional de sequências e verificação de contagens dentro de uma única transação; qualquer erro solicita rollback.

## Evidência PostgreSQL isolada — CI #70 e CI #73
- O pipeline provisiona um banco de aplicação e um banco descartável separado para restauração.
- O teste de integração cria um ZIP de fixture com checksums e dados sintéticos; não usa backup nem dados de produção.
- A simulação padrão confirma rollback da migração/schema e deixa o banco descartável sem tabelas.
- A restauração confirmada valida registros, exclusão de sessões e avanço correto de sequência.
- **CI #73 — commit `8885c24691e5299ce7d5be2487bc5c7a10d0fc10`:** `npm run check` e `npm test` concluíram com sucesso.
- A CI #73 também valida o relatório estruturado por tabela (linhas esperadas/reais, resultado e indicação de tabela ignorada).
- Um teste injeta uma violação de chave estrangeira durante a inserção e confirma que a transação reverte o schema e os dados, deixando o banco isolado sem tabelas.
- Esta evidência comprova a restauração PostgreSQL em CI isolada, mas **não** comprova recuperação dos artigos/páginas Blogger, comentários, temas, mídia ou uma restauração de produção.
- A chave `TOKEN_ENCRYPTION_KEY` continua sendo requisito externo para descriptografar tokens: deve ser guardada em local privado e recuperada por procedimento seguro, nunca incluída no ZIP/Git/conversa.
- Sessões não são restauradas; artigos e páginas Blogger permanecem apenas como JSON no ZIP.
- **Estado de publicação:** PR #10 continua aberta. Nenhuma alteração foi mesclada ou implantada; a interface não habilita restauração em produção.

## Trabalho adicional desta execução — 3 de dezembro de 2026

- A CI #74 foi confirmada no HEAD anterior às correções desta rodada: job `test`, `npm run check` e `npm test` concluídos com sucesso.
- O workflow agora observa explicitamente `src/backup-upload.js` e `test/backup-upload.test.js`.
- Foram adicionados testes de leitura ZIP para arquivo válido, traversal, caminho absoluto, duplicidade, arquivo malformado e limites declarados.
- A inspeção encontrou e corrigiu a rejeição indevida de entradas de diretório terminadas em barra. O validador agora permite diretórios internos normais e rejeita caminhos com unidade Windows.
- Foi criado `docs/token-encryption-key-recovery.md` com procedimento para preservar a chave sem expô-la no repositório, ZIP, logs ou conversa.
- **CI #89 — run ID `47098151760`, job ID `144224534096`, commit `f9487f1cf967b39e0c2934c9e74267a7b255cd35`:** concluída com sucesso. `npm run check` e `npm test` passaram; a execução incluiu testes de ZIP com nomes originais maliciosos, diretórios, duplicidade e links simbólicos, além da integração PostgreSQL isolada já existente.
- O progresso em memória permanece local à instância; não é histórico durável. A interface continua sem ação de restauração.

- O guia de restauração foi corrigido: `DATABASE_URL` permanece como referência da aplicação e `RESTORE_DATABASE_URL` aponta exclusivamente para o banco descartável. As duas URLs não podem identificar o mesmo host/porta/banco.
- A CI #89 comprova o HEAD `f9487f1cf967b39e0c2934c9e74267a7b255cd35`; qualquer commit posterior deve ter sua própria execução conferida antes de declarar o HEAD validado.


## Nova execução — cobertura dos nove blogs e validação semântica Blogger

**Data:** 3 de dezembro de 2026  
**Branch:** `feat/professional-backup-recovery-center`

1. **Inventário:** foi recuperada a conclusão das auditorias do ZIP de 03/12: arquivo e checksums íntegros, mas cobertura incompleta; Vitanique (`5569254329081002661`) estava cadastrado sem diretório/conteúdo e sem entrada individual no manifesto.
2. **Inventário API:** `listBlogs` agora percorre todas as páginas da lista de blogs, rejeita IDs ausentes/duplicados, tokens repetidos e limite de paginação.
3. **Testes de inventário:** adicionados testes para duas páginas de blogs, IDs duplicados, ID ausente e token repetido.
4. **Contrato de cobertura:** o validador exige inventário individual de todos os blogs registrados, estado final completo, resultados `empty` ou `with_content`, totais por blog e totais globais.
5. **Prova de paginação:** cada blog precisa demonstrar consulta concluída de artigos e páginas; coleção vazia é válida apenas quando a chamada final sem token de continuação foi registrada.
6. **Verificação dos lotes:** o validador confere caminho/diretório do blog, tipo de coleção, número sequencial da parte, quantidade de itens, IDs de conteúdo únicos e correspondência com as contagens declaradas.
7. **Rejeição de incompletude:** pacotes com blog omitido, paginação incompleta, conteúdo ausente, totais divergentes, diretório sem blog ou blog marcado falsamente como vazio são recusados.
8. **Painel:** a resposta de validação agora inclui contagem de blogs/artigos/páginas e relatório por blog; a interface do tablet mostra os resultados individuais sem executar restauração.
9. **Testes:** fixtures de restauração atualizadas para o contrato explícito Blogger; testes de regressão cobrem as falhas de cobertura. A CI da execução está em andamento e precisa ser confirmada no HEAD final.
10. **Decisão:** o ZIP antigo permanece evidência e pode ser rejeitado pelo novo validador por falta de prova individual; não foi modificado nem restaurado. A validação do arquivo real depende de ele estar disponível como anexo para upload no painel após a implantação autorizada do código.

**Limite atual:** a execução não consultou a conta Blogger real, não regenerou o backup, não alterou produção, não fez merge e não fez deploy. O diagnóstico definitivo da causa da ausência do Vitanique depende de consultar os logs da exportação original e/ou testar o acesso atual à API com a conta autorizada.


### Fechamento desta execução — evidência e limites

- **CI #107 — run ID `47099798923`, job ID `144230244915`, commit `1e6ab7ad859938f98b7d7c9db00b676d4c28d8fe`:** `npm run check` e `npm test` concluídos com sucesso; inclui a validação semântica por blog, testes de inventário e integração PostgreSQL isolada.
- **CI #108 — run ID `47099868532`, job ID `144230485501`, commit `8053c70ed62c30bdbcdb6dc12b7c39bae1a046f4`:** `npm run check` e `npm test` concluídos com sucesso após a atualização do texto do painel.
- **CI #111 — run ID `47100070079`, job ID `144231184280`, commit `494cb474ab18fdc6579feb3540ab028b23c83300`:** `npm run check` e `npm test` concluídos com sucesso. Inclui a validação do tipo de registro Blogger e fixtures de conteúdo compatíveis com o exportador.
- A validação agora reconcilia `apiVisibleBlogs`, `registeredBlogs` e `unregisteredApiBlogIds`; soma os itens declarados por página; valida `article`/ `page`, conteúdo HTML textual, IDs únicos e contagens por blog e globais.
- O teste de blog vazio confirma que zero artigos/páginas é aceito apenas quando ambas as paginações foram explicitamente concluídas com zero itens.
- A CI #111 valida o código até o commit `494cb474ab18fdc6579feb3540ab028b23c83300`. Commits posteriores de documentação devem ter CI própria conferida.
- **ZIP real:** os bytes do arquivo `blogger-admin-backup-2026-12-03.zip` não estavam anexados nem acessíveis como arquivo ZIP nesta execução; foram usados somente os relatórios de auditoria anteriores para identificar a falha do Vitanique. Portanto, esta rodada não recalculou novamente o SHA-256 do ZIP original nem o enviou ao validador novo.
- O validador novo deve recusar pacotes antigos que não comprovem inventário individual e paginação completa; isso é intencional para não chamar um arquivo estruturalmente íntegro de backup completo.
- Nenhuma consulta real à API Blogger, gravação Blogger, restauração ou alteração de produção foi executada. PR #10 continua aberta; sem merge e sem deploy.


### Reconciliation adicional — manifesto versus banco exportado

- O manifesto agora registra `exportedByUserId` além do e-mail do usuário exportador.
- O validador localiza o usuário em `app_users` por ID/e-mail e compara o conjunto de `blogger_blog_id` em `blogs` para esse usuário com o conjunto individual do manifesto Blogger.
- A validação identifica e rejeita IDs cadastrados ausentes do manifesto, IDs declarados sem registro no banco e IDs ausentes/duplicados na tabela.
- Foi adicionada fixture de regressão que simula um blog cadastrado omitido do manifesto, mesmo quando os totais do manifesto tentam declarar zero blogs.
- A integração PostgreSQL isolada agora usa um usuário e blog sintéticos coerentes entre tabelas e manifesto; um blog vazio é aceito apenas com ambas as paginações concluídas.
- Esta camada permite apontar o ID exato de um blog omitido a partir dos dados internos do próprio ZIP, sem depender apenas da contagem declarada pelo exportador.
- A CI desta reconciliação ainda precisa ser confirmada no HEAD final antes de declarar esta extensão aprovada.


### Compatibilidade de manifesto legado e CI final da reconciliação

- Para backups formatVersion 2 que ainda não tenham `exportedByUserId`, o validador usa `generatedBy` somente quando o e-mail resolve para exatamente um registro em `app_users`. Correspondências zero ou múltiplas são recusadas.
- Testes cobrem a resolução legada única e a recusa de e-mail ambíguo.
- **CI #119 — run ID `47100640593`, job ID `144233155790`, commit `6715da788b363d3ca97f891c536488d6e932f585`:** sucesso em `npm run check` e `npm test`, incluindo a reconciliação entre `app_users`, `blogs` e manifesto.
- **CI #120 — run ID `47100660709`, job ID `144233227229`, commit `7ea124bc395b0e690d162def5b27e201d5ae3d6e`:** sucesso em `npm run check` e `npm test`.
- **CI #121 — run ID `47100757712`, job ID `144233565759`, commit `0eba693595301850b04b11364d2d2e916ffcbad0`:** sucesso em `npm run check` e `npm test` para o fallback legado.
- **CI #122 — run ID `47100787641`, job ID `144233669234`, commit `54119f75d3257b857faf3a48799026028601c59a`:** sucesso em `npm run check` e `npm test`; inclui testes de resolução legada, e-mail ambíguo e blog cadastrado omitido do manifesto.
- Os commits de documentação posteriores a `54119f75...` ainda precisam de CI própria antes de declarar o HEAD mais recente validado.


- **CI #123 — run ID `47100954771`, commit `e0cf5eab2ce5e0f721b171e561a4cd1d98e20a49`:** sucesso em `npm run check` e `npm test` após a documentação da compatibilidade legada.
- **CI #124 — run ID `47100981818`, job ID `144234353903`, commit `a89e6d6f487707754b97c3d8965162750908bf91`:** sucesso em `npm run check` e `npm test`; o HEAD completo com a documentação de fechamento foi validado.
