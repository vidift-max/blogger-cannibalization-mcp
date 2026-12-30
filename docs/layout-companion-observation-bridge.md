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

## Ponte local autenticada entre a extensão e o Companion

A importação manual continua disponível como alternativa, mas foi adicionada uma ponte local para evitar selecionar o arquivo JSON.

### Pareamento e consentimento
1. O usuário inicia uma inspeção válida no Companion. O aplicativo abre um listener HTTP apenas em `127.0.0.1:43127`; ele não escuta interfaces de rede externas.
2. Na extensão, o usuário toca em **Conectar ao Companion**. Só nesse momento o navegador solicita a permissão opcional `http://127.0.0.1/*`.
3. A extensão gera um nonce aleatório e abre `blogger-layout-camera://pair`, enviando seu ID de extensão e o nonce ao Companion.
4. O Companion exibe o ID da extensão e aguarda aprovação explícita. Sem aprovação, o endpoint local de pareamento responde como pendente.
5. Depois da aprovação, a extensão recebe um token local de sessão, guardado apenas em `chrome.storage.session`.

### Transporte e isolamento
- A ponte aceita somente `POST /pair` e `POST /observation`.
- A origem é conferida contra o ID exato da extensão pareada (`chrome-extension://<id>`); CORS nunca usa curinga.
- O payload de observação é limitado a 96 KiB e precisa ter o formato/versionamento esperado.
- O token local da extensão é diferente do token de acesso à plataforma.
- O token da plataforma permanece no processo Companion. O aplicativo encaminha a observação ao endpoint HTTPS existente com esse token.
- O servidor central repete a sanitização e revalida usuário, blog, execução, fingerprint e estado remoto (inclusive pausa/parada) antes de gravar.
- A extensão não tem permissão para cookies, não recebe token Google/MCP e não faz chamadas de rede externas.
- Se o listener local não iniciar ou a ponte falhar, o JSON manual continua disponível; nenhuma captura anterior é apagada.

### Estado e validação pendente
A implementação foi adicionada ao código e aos testes automatizados. A confirmação de CI nativa ainda é necessária, assim como o teste manual com a extensão instalada, o Companion executando e uma sessão real do Layout do Blogger. Até esses testes passarem, a ponte deve ser considerada **implementada, mas não validada em ambiente real**. A extensão continua somente leitura: não clica, não abre/fecha Gadgets e não altera o Blogger.
