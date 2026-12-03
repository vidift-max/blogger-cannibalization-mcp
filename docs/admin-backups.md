# Backup administrativo

## Acesso
A página fica em `/api/admin-backup/page`. A API exige sessão Google válida, CSRF e correspondência exata do e-mail autenticado com a variável de ambiente `ADMIN_EMAILS` (lista separada por vírgulas). Sem a variável, o acesso é negado por padrão.

Configure `ADMIN_EMAILS` no ambiente do serviço Render com o e-mail da conta Google administradora. Não grave o e-mail em arquivos do repositório.

## Exportação
O administrador baixa um ZIP diretamente pelo navegador. O ZIP contém:
- `manifest.json`: data, escopo, identidade do usuário exportador, contagem por tabela, SHA-256 de cada JSON, inventário dos blogs registrados e estado de exportação individual;
- `database/schema-inventory.json`: colunas, tipos, defaults e restrições;
- `database/tables/*.json`: linhas de todas as tabelas-base do schema `public`; 
- `blogger/<blog-id>/articles/` e `pages/`: lotes de artigos e páginas de cada blog registrado no banco. O manifesto registra cada blog individualmente, páginas consultadas, quantidade retornada, presença de token de continuação e conclusão de cada coleção.

O endpoint não grava cópias persistentes no servidor e não publica arquivos no GitHub. A exportação é somente leitura para as tabelas de negócio. Registra início, conclusão e falhas, vinculados a um identificador de execução. Durante a exportação, a página administrativa consulta um endpoint de progresso protegido por sessão e CSRF, mostrando tabelas processadas, blogs concluídos e contagens de artigos/páginas por blog. Os arquivos de artigos/páginas carregam apenas a identidade do blog; o estado final e a classificação `empty` (consulta concluída sem itens) ou `with_content` ficam no manifesto, evitando serializar o estado transitório `pending` em cada lote. O estado de progresso é mantido apenas em memória do processo e expira após 30 minutos; não é um histórico durável nem é compartilhado entre instâncias do serviço. Se o serviço for escalado horizontalmente, será necessário mover esse estado para um armazenamento compartilhado. O sucesso só é registrado depois que a resposta HTTP termina de transferir o ZIP. O manifesto separa os horários do snapshot PostgreSQL e da coleta do Blogger e informa que eles não são um snapshot atômico único.

## Limitações e proteção
Este formato é uma exportação lógica JSON, **não** é um `pg_dump`, não pode ser aberto com `pg_restore` e não inclui roles, extensões, configurações do servidor nem recursos do Blogger além de artigos e páginas retornados pela API; a exportação depende de uma conexão Google válida. Deve ser tratado como uma cópia de dados, não como prova de restauração integral.

A tabela PostgreSQL `posts` é o conjunto local usado pela análise SEO e é preenchida pela sincronização explícita de cada blog. Ela não representa, por si só, o inventário completo do Blogger. A exportação Blogger do ZIP consulta diretamente a API para cada blog registrado e inclui artigos/páginas independentemente da presença desses artigos na tabela local `posts`; portanto, diferenças entre as contagens dessas duas fontes não comprovam perda no ZIP.

O ZIP inclui `oauth_tokens` com tokens criptografados e hashes de sessão/CSRF. Trate-o como altamente sensível, guarde-o fora do repositório e não o compartilhe. O endpoint envia cabeçalhos `no-store`, exige CSRF e limita exportações por conta a uma por cinco minutos.

Os estados `complete` no manifesto indicam que a paginação daquela coleção terminou sem erro; uma coleção com zero itens também registra a consulta vazia concluída. O recurso ainda é uma exportação lógica JSON, não um backup nativo PostgreSQL. A restauração integral deve ser implementada e testada em banco isolado antes de chamar esse recurso de backup completo. O recurso não altera nem restaura dados de produção.


## Restauração isolada (experimental)
O utilitário `scripts/restore-admin-backup.js` valida o ZIP e pode restaurar somente as tabelas PostgreSQL em um banco isolado criado para teste. Ele não restaura artigos/páginas diretamente no Blogger e não restaura sessões antigas (`user_sessions`). Os tokens OAuth criptografados só são aceitos quando `TOKEN_ENCRYPTION_KEY` corresponde à chave usada na exportação.

Configure `DATABASE_URL` para continuar identificando a conexão principal da aplicação (usada apenas como referência de comparação; não será o destino da restauração) e configure `RESTORE_DATABASE_URL` para um banco separado, descartável e vazio cujo nome contenha `restore`, `test`, `sandbox` ou `recovery`. Confirme o nome exato do banco de destino com `RESTORE_CONFIRM_DATABASE` e configure `RESTORE_CONFIRM_EMPTY_DATABASE=YES`. O utilitário bloqueia quando `RESTORE_DATABASE_URL` identifica o mesmo host/porta/banco de `DATABASE_URL`, exige que o schema `public` do destino esteja vazio, executa as migrações pela conexão isolada e compara tabelas, colunas e restrições com o inventário do ZIP.

A execução padrão é somente validação, sem inserir linhas:
```sh
npm run restore:admin-backup -- /caminho/backup.zip
```

Somente depois de revisar a validação, em banco isolado e com a chave de criptografia correta, a gravação de teste exige adicionalmente `RESTORE_EXECUTE=YES`. Nunca substitua `DATABASE_URL` pela URL do destino: mantenha as duas conexões separadas. O utilitário recusa bancos cujo nome não indique ambiente de teste e não contém comandos `DROP`, `TRUNCATE` ou exclusão de dados. Ainda é necessário executar e documentar um teste real de restauração antes de classificar o processo como comprovado.

## Preservação da chave de criptografia

Antes de qualquer recuperação, preserve a variável `TOKEN_ENCRYPTION_KEY` original separadamente. O ZIP não contém essa chave e uma chave nova não descriptografa os tokens existentes. Siga o procedimento de [preservação e recuperação da chave](token-encryption-key-recovery.md); nunca coloque o valor no ZIP, GitHub, logs ou conversas.

## Validação de cobertura Blogger

O validador não considera suficiente a integridade dos checksums. Ele identifica o usuário exportador por ID/e-mail e cruza os IDs de blogs da tabela PostgreSQL `blogs` desse usuário com o manifesto Blogger, detectando blogs cadastrados que tenham sido omitidos. Também exige inventário individual de todos os blogs registrados, resultado final `complete`, evidência de paginação concluída para artigos e páginas, sequência das partes, tipo de registro (`article`/`page`), conteúdo HTML textual, identificadores únicos de conteúdo e correspondência entre soma dos itens reportados por página, contagens por blog, totais globais e JSONs efetivamente presentes no ZIP. O inventário também reconcilia a quantidade de blogs visíveis pela API com os blogs registrados e os IDs visíveis não cadastrados.

Um blog sem artigos e sem páginas só é considerado exportado quando ambas as consultas foram concluídas e registradas explicitamente como vazias. Se um blog estiver ausente do manifesto, se faltar um lote ou se as contagens divergirem, a validação rejeita o pacote como incompleto.

A validação apresenta o resultado individual por blog no painel. Ela não consulta nem altera o Blogger; apenas verifica a evidência preservada no ZIP. Backups antigos que não tenham inventário individual/paginação comprovável podem ser recusados mesmo que o ZIP e os checksums estejam íntegros.

Para compatibilidade com backups antigos da versão 2, se `exportedByUserId` não existir, o validador tenta resolver o usuário pelo e-mail `generatedBy`, mas só aceita quando esse e-mail corresponde a exatamente um registro em `app_users`. Se houver zero ou vários resultados, o pacote é recusado; não há escolha ambígua do proprietário.
