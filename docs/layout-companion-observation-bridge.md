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

## Etapa implementada nesta branch

O servidor agora dispõe de um primeiro endpoint de recebimento:
- `POST /api/editorial/media/guided-captures/companion-observation`;
- exige o token temporário emitido para o Companion;
- valida usuário, blog, execução, fingerprint e estado remoto antes de persistir;
- aceita somente o formato sanitizado de inventário descrito acima;
- grava a observação numa tabela própria, isolada por usuário/blog/execução;
- limita cada execução a 120 observações, com trava transacional por execução para impedir que envios simultâneos ultrapassem a cota;
- inclui a nova tabela no backup individual, com consulta paginada e escopo do proprietário;
- devolve somente o identificador e contadores da observação, sem expor conteúdo de outros tenants.

A migration `048_layout_companion_observations.sql` cria a tabela e os índices. Ela **não foi aplicada** a nenhum banco. O endpoint ainda não está ligado à extensão nem ao Companion por transporte local; portanto, não declarar que o inventário já chega automaticamente à plataforma.

## Fluxo de importação assistida disponível no Companion

A versão atual acrescenta um caminho de integração sem copiar tokens:
1. A extensão examina somente a aba autorizada do Layout e salva o JSON sanitizado no dispositivo.
2. No Companion, o usuário seleciona **Importar diagnóstico da extensão** e escolhe esse arquivo.
3. O Companion verifica o formato, tamanho e vínculo com a inspeção ativa.
4. O aplicativo envia o inventário ao endpoint HTTPS usando o token temporário já mantido em memória pelo próprio Companion.
5. O servidor repete a sanitização, revalida a execução e guarda a observação privada.

Esse caminho não exige copiar tokens, URLs ou prompts. Ainda exige selecionar o arquivo manualmente: a ponte automática extensão↔aplicativo (Native Messaging ou transporte local autenticado) continua pendente e não deve ser descrita como pronta. O importador não executa comandos no navegador nem modifica o Blogger.
