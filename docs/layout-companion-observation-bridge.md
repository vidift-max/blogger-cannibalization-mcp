# Ponte de observação do Layout — contrato inicial

## Objetivo
Receber um inventário estrutural mínimo da extensão Chromium e vinculá-lo a uma sessão de inspeção já autorizada pelo proprietário. A primeira versão é estritamente de leitura: não envia comandos ao DOM, não clica, não digita e não altera o Blogger.

## Limite desta etapa
O módulo `src/layout-companion-observation.js` define e testa a sanitização do payload no servidor. Ele **não cria ainda um canal de transporte**, não autentica a extensão e não grava observações no banco. A extensão permanece no estado de exportação local até a próxima etapa de integração.

## Contrato permitido
- Origem fixa: `https://www.blogger.com`.
- Caminho sempre redigido: `/blog/layout/[blog-id-redacted]`.
- Máximo de 300 elementos e 96 KiB por observação.
- Campos permitidos: índice, tipo de elemento, classes estruturais limitadas, papel ARIA, rótulos, estado expandido e título de iframe.
- IDs de elementos, valores de formulário, cookies, tokens, texto de postagem, URLs completas e identificadores privados não fazem parte do contrato.
- Endereços de e-mail são removidos antes de persistir o resultado.
- Propriedades extras são descartadas; tags e índices são validados.

## Autorização que a integração deverá exigir
1. O usuário entra na plataforma e escolhe explicitamente o blog.
2. A plataforma cria um código de pareamento de uso único, curto e com expiração.
3. A extensão troca o código por um token separado, armazenado somente em memória; nunca reutiliza cookie, token Google ou token MCP.
4. O token fica vinculado a usuário, blog, execução de captura e expiração.
5. Cada envio revalida execução ativa, revisão de permissão e estado PAUSADO/PARADO.
6. Replay, sessão expirada, origem inesperada, payload inválido ou vínculo alterado resultam em bloqueio.
7. Revogação encerra a ponte. O transporte será HTTPS e exigirá configuração explícita do host permitido na extensão.

## Próxima implementação
Adicionar pareamento, autenticação de dispositivo, armazenamento limitado e endpoints de observação; testar isolamento entre usuários, replay, expiração, revogação, pausa/parada e payload. Só depois conectar a extensão. Nenhuma execução DOM será incluída nessa fase.
