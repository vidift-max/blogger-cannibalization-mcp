# Backup administrativo

## Acesso
A página fica em `/api/admin-backup/page`. A API exige sessão Google válida, CSRF e correspondência exata do e-mail autenticado com a variável de ambiente `ADMIN_EMAILS` (lista separada por vírgulas). Sem a variável, o acesso é negado por padrão.

Configure `ADMIN_EMAILS` no ambiente do serviço Render com o e-mail da conta Google administradora. Não grave o e-mail em arquivos do repositório.

## Exportação
O administrador baixa um ZIP diretamente pelo navegador. O ZIP contém:
- `manifest.json`: data, escopo, contagem por tabela, SHA-256 de cada JSON exportado e estado global de conclusão;
- `database/schema-inventory.json`: colunas, tipos, defaults e restrições;
- `database/tables/*.json`: linhas de todas as tabelas-base do schema `public`;
- `blogger/<blog-id>/articles/part-*.json` e `pages/part-*.json`: artigos e páginas retornados pela API do Blogger.

O manifesto registra cada blog em `blogger.perBlog`, com ID, nome, URL, contagens, quantidade de páginas consultadas e estado da coleta de artigos e páginas. Uma resposta vazia da API também gera um arquivo JSON com lista vazia; assim, um blog consultado sem conteúdo não desaparece do ZIP.

Antes de iniciar a exportação, o sistema compara os IDs de blogs cadastrados no PostgreSQL com os IDs retornados pela API do Blogger. Se houver divergência, o backup é bloqueado com HTTP 409 e o administrador deve sincronizar a lista de blogs e tentar novamente. Erros durante a paginação interrompem a geração do ZIP; um pacote parcial não deve ser tratado como backup válido.

Ao concluir a geração do arquivo, o sistema registra `admin_database_backup_completed` em `audit_events`. A ausência desse evento não deve ser interpretada como prova de que o download chegou integralmente ao dispositivo.

O endpoint não grava cópias permanentes no servidor e não publica arquivos no GitHub. A exportação é somente leitura para as tabelas de negócio; registra eventos de auditoria.

## Limitações e proteção
Este formato é uma exportação lógica JSON, **não** é um `pg_dump`, não pode ser aberto com `pg_restore` e não inclui roles, extensões, configurações do servidor nem recursos do Blogger além de artigos e páginas retornados pela API. A exportação depende de uma conexão Google válida. Deve ser tratada como cópia de dados, não como prova de restauração integral.

O ZIP inclui `oauth_tokens` com tokens criptografados e hashes de sessão/CSRF. Trate-o como altamente sensível, guarde-o fora do repositório e não o compartilhe. A criptografia dos tokens usa AES-256-GCM; a chave `TOKEN_ENCRYPTION_KEY` deve permanecer apenas no ambiente protegido do serviço e nunca ser incluída no ZIP ou no repositório. A rotação da chave exige um procedimento controlado de recriptografia dos tokens existentes.

As sessões exportadas não devem ser reutilizadas em uma restauração. Invalide as sessões antigas e exija novo login.

O backup ainda precisa de um procedimento separado de restauração lógica do banco e de um teste de restauração em ambiente isolado antes de ser considerado recuperável. O recurso não altera nem restaura dados de produção.
