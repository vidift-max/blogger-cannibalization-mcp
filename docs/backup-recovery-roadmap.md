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
4. Limitar tamanho comprimido/descomprimido, quantidade de entradas, taxa de compressão e tempo de processamento do ZIP.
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


## Progresso — reforço da restauração isolada (nova rodada)

- O script de restauração não usa mais o pool padrão do aplicativo: exige `RESTORE_DATABASE_URL` dedicado.
- A conexão de destino é comparada com `DATABASE_URL` pela identidade host/porta/banco/usuário; a mesma base é bloqueada mesmo que a senha seja diferente.
- O nome do banco precisa identificar claramente um ambiente `restore`, `test`, `sandbox` ou `recovery`, com confirmação exata do nome e confirmação explícita de banco descartável.
- Antes de executar a migração, o script verifica se o schema `public` não contém tabelas, views, materialized views, sequências ou foreign tables. Se encontrar qualquer objeto, interrompe sem migrar.
- A migração agora é executada pela própria conexão isolada, nunca pelo pool geral da aplicação.
- O reinício de sequências foi alterado de `setval()` (não transacional) para `ALTER SEQUENCE ... RESTART`, que participa da transação de restauração.
- Foram adicionados testes para conexão igual à produção, URL dedicada ausente, nome não isolado, confirmação incorreta e ausência de confirmação de banco vazio.
- **Limite atual:** isso fortalece a barreira de isolamento e os testes unitários; ainda não comprova uma restauração end-to-end em PostgreSQL descartável. O painel permanece sem botão de restauração.
- **Configuração exigida para futura simulação:** `DATABASE_URL` (conexão principal, usada apenas para comparação) e `RESTORE_DATABASE_URL` (banco descartável independente), além das duas confirmações. Nunca colocar valores dessas URLs em issues, commits ou conversas.


## Rodada de transação e dry-run — concluída nesta branch

- A inspeção do banco isolado e a execução da migração passaram a ocorrer dentro da mesma transação que controla a restauração.
- O modo padrão (RESTORE_EXECUTE diferente de YES) agora faz rollback também da migração/schema temporário, em vez de deixar objetos criados no banco após um dry-run.
- A execução confirmada mantém migração, inserções, ajuste transacional de sequências e verificação de contagens dentro de uma única transação; qualquer erro solicita rollback.
- Foram adicionados testes de ordem transacional para dry-run, commit bem-sucedido e rollback em falha.
- **Não é uma prova end-to-end:** os testes usam cliente PostgreSQL simulado. Ainda é necessário executar contra um PostgreSQL descartável real antes de habilitar qualquer restauração no painel.


## Evidência de restauração PostgreSQL isolada — CI #70

- O pipeline agora provisiona dois bancos distintos: um banco de aplicação para gerar o inventário de schema e um banco separado com nome explícito de restauração.
- O teste de integração constrói um ZIP de fixture com checksums e dados de teste; não usa backup nem dados de produção.
- Primeiro executa o script no modo padrão e confirma que a migração/schema foram revertidos e que o banco isolado continua sem tabelas.
- Em seguida executa a restauração confirmada no banco descartável e confere registros restaurados, exclusão de sessões e avanço correto de sequência.
- **Resultado observado:** CI #70 concluiu `npm run check` e `npm test` com sucesso; o teste de integração “restores a checksummed archive into an isolated empty PostgreSQL database” passou.
- Esta evidência valida o fluxo PostgreSQL em CI isolado, não a recuperação dos artigos/páginas Blogger, comentários, temas, mídia ou uma restauração de produção.
- O painel continua sem ação de restauração. PR #10 permanece aberto e sem deploy.
