# Cofre privado de capturas do Layout Blogger

## Separação obrigatória

As capturas do Layout podem conter nomes de conta, endereços de e-mail, rascunhos ou outras informações do painel administrativo. Por isso, elas **não podem compartilhar um bucket público de imagens editoriais**.

Use um bucket R2 separado, privado, sem domínio público personalizado e sem habilitar `r2.dev`. Não exponha URL pública de objeto. O backend deve ler as imagens por API S3 autenticada e entregá-las somente após validar a sessão e o proprietário.

## Configuração necessária (não executar automaticamente)

- `GUIDED_CAPTURE_R2_ACCOUNT_ID`
- `GUIDED_CAPTURE_R2_BUCKET`
- `GUIDED_CAPTURE_R2_ACCESS_KEY_ID`
- `GUIDED_CAPTURE_R2_SECRET_ACCESS_KEY`
- `GUIDED_CAPTURE_R2_PRIVATE_BUCKET_CONFIRMED=true`

A última variável é uma confirmação operacional: só pode ser definida depois de verificar no painel Cloudflare que o bucket dedicado não tem acesso público nem domínio customizado. Não reutilizar as variáveis `EDITORIAL_MEDIA_R2_*` da biblioteca pública/editorial.

## Limites impostos pela aplicação

- Até 5 MB por captura, somente WebP decodificado e reprocessado no servidor.
- Dimensões entre 800 × 450 e 1920 × 1920.
- Até 6 capturas por missão e 100 capturas por blog.
- Até 100 MB por blog e 500 MB por conta.
- Isolamento por usuário e blog selecionado.
- Upload remoto somente após confirmação explícita do usuário.
- Leitura via endpoint autenticado, `Cache-Control: private, no-store`, sem URL pública.
- Excluir uma captura invalida o progresso das missões do blog para exigir nova conferência.

Esses limites são travas da aplicação, não garantia de custo zero. O uso acima da franquia Cloudflare R2 aplicável pode gerar cobrança. Não criar bucket, inserir segredos, alterar DNS, ativar serviço ou fazer deploy sem uma revisão específica dos custos e autorização do proprietário.

## Estado inicial

A migration `038_guided_layout_capture_vault.sql` cria apenas as tabelas de metadados e progresso. Ela não foi aplicada automaticamente. O backup PostgreSQL inclui esses metadados e o caminho opaco do objeto, mas não baixa os bytes do R2; uma restauração que precise recuperar as imagens depende de preservar o mesmo bucket privado e seus objetos. Enquanto a migration e as variáveis do bucket privado não estiverem prontas, a aplicação permanece em modo local e não envia imagens.
