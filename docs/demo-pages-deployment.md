# Publicar a demonstração visual gratuitamente

A demonstração é uma página estática isolada: `public/demo.html`. Ela contém dados fictícios e não acessa Blogger, OAuth, banco de dados, variáveis de ambiente ou credenciais.

## O que será publicado

O workflow `.github/workflows/demo-pages.yml` copia **somente** `public/demo.html` para `_site/index.html` e publica esse diretório no GitHub Pages. Nenhum outro arquivo do repositório é enviado ao site.

A publicação é manual. Não existe deploy automático a cada commit e o workflow não publica a aplicação backend.

## Configuração única no GitHub

Depois que esta alteração estiver integrada à branch padrão:

1. Abra o repositório `vidift-max/blogger-cannibalization-mcp`.
2. Entre em **Settings → Pages**.
3. Em **Build and deployment → Source**, selecione **GitHub Actions**.
4. Salve a configuração, se o GitHub solicitar.

O Pages precisa estar habilitado para o repositório. Para repositórios públicos, o GitHub Pages está disponível no plano gratuito; não é necessário Render, cartão, domínio próprio ou servidor pago. Confira os limites e condições atuais do GitHub Pages na documentação oficial antes de ampliar o uso.

## Como publicar a demonstração

1. Abra a aba **Actions** do repositório.
2. Selecione **Publish visual demo to GitHub Pages**.
3. Toque em **Run workflow** e escolha a branch padrão.
4. Aguarde o job **deploy-demo** terminar com sucesso.
5. Abra o endereço apresentado no resumo do deploy. Para este repositório, o endereço esperado é `https://vidift-max.github.io/blogger-cannibalization-mcp/`.

A primeira publicação pode levar alguns minutos para ficar disponível.

## Segurança e limites

- O workflow só pode ser executado manualmente.
- O artefato contém apenas a demonstração estática.
- Não copie credenciais, tokens, arquivos `.env`, dados de clientes ou exportações de blogs para a pasta publicada.
- A demonstração não representa uma conta conectada e seus números são fictícios.
- O deploy da demonstração não publica alterações em nenhum blog.
- A aplicação backend continua separada e não é hospedada pelo GitHub Pages.

## Estado antes da primeira publicação

A existência deste workflow não significa que o site já esteja publicado. É necessário integrar a alteração à branch padrão, habilitar **GitHub Actions** como fonte do Pages e executar o workflow manualmente. Até que isso aconteça, não há URL pública confirmada.
