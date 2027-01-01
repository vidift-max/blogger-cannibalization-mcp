# Ponte de observação do Layout — contrato inicial

## Objetivo
Receber um inventário estrutural mínimo da extensão Chromium e vinculá-lo a uma sessão de inspeção já autorizada pelo proprietário. A primeira versão é estritamente de leitura: não envia comandos ao DOM, não clica, não digita e não altera o Blogger.

## Limite desta etapa
O servidor já sanitiza e armazena observações autenticadas, e o código da ponte local entre extensão e Companion foi adicionado. A implementação ainda precisa concluir CI nativa e testes reais de navegador; até lá, não deve ser considerada operacional. O fluxo continua estritamente read-only.

## Contrato permitido
- Origem fixa: `https://www.blogger.com`.
- Caminho sempre redigido: `/blog/layout/[blog-id-redacted]`.
- Máximo de 300 elementos e 96 KiB por observação.
- Campos permitidos: índice, tipo de elemento, classes estruturais limitadas, papel ARIA, rótulos, estado expandido e título de iframe.
- IDs de elementos, valores de formulário, cookies, tokens, texto de postagem, URLs completas e identificadores privados não fazem parte do contrato.
- Endereços de e-mail são removidos antes de persistir o resultado.
- Propriedades extras são descartadas; tags e índices são validados.

## Modelo de autorização implementado
1. A plataforma prepara uma inspeção e o Companion troca o código de uso único por um token central temporário, vinculado ao usuário, blog, execução e fingerprint.
2. O token central permanece somente no processo Companion; ele não é entregue à extensão.
3. A extensão solicita permissão opcional para `http://127.0.0.1/*` somente após clique explícito.
4. O pareamento local usa um nonce aleatório enviado por deep link. O Companion mostra o ID exato da extensão e exige aprovação do usuário.
5. Depois da aprovação, a extensão recebe um token local distinto, armazenado em `chrome.storage.session`.
6. O listener aceita somente as rotas locais de pareamento e observação, valida a origem exata da extensão e limita cada observação a 96 KiB.
7. O Companion encaminha o inventário ao endpoint HTTPS; o servidor central revalida token, usuário, blog, execução, fingerprint e estado PAUSADO/PARADO.
8. Negação, revogação, encerramento da sessão ou parada remota invalidam o acesso local.

## Próximas etapas
Concluir CI nativa em Linux/macOS/Windows e executar teste manual com extensão instalada, Companion aberto e uma sessão real do Blogger. Só depois do inventário real e da revisão dos seletores será possível avaliar automação de abrir/fechar Gadgets. Nenhuma execução DOM automatizada está incluída nesta etapa.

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

A migration `050_layout_companion_observations.sql` cria a tabela e os índices. Ela **não foi aplicada** a nenhum banco. O endpoint está conectado ao Companion por código através da ponte local descrita abaixo; a operação ponta a ponta ainda depende de validação real.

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


## Additional loopback request validation

The local bridge now rejects requests unless the HTTP `Host` header is exactly `127.0.0.1:43127`, before evaluating the extension origin or CORS headers. This is an additional DNS-rebinding defense; it does not replace the exact extension-origin check, explicit pairing approval, nonce consumption, short token lifetime, payload limit, or session revalidation. The Rust unit test covers accepted and rejected Host values. This hardening is pending CI and real-browser verification.


## Auditoria de distribuição — lacuna identificada em 2027-01-01

A árvore Git da branch `integration/layout-camera-foundation` foi consultada recursivamente. Não há diretório de extensão, `manifest.json` do Chrome, service worker, script de conteúdo nem pacote ZIP de extensão nesta branch. Portanto, embora o Companion tenha o listener local e testes de contrato, o lado navegador descrito no fluxo de pareamento não está presente no repositório desta branch e não pode ser instalado/testado a partir dela.

Antes de declarar a ponte completa, é necessário:
1. Adicionar a extensão Chromium como componente versionado, com Manifest V3 e permissões mínimas.
2. Implementar o botão de pareamento explícito, nonce, troca via deep link e token de sessão em `chrome.storage.session`.
3. Implementar leitura estrutural limitada somente às páginas de Layout do Blogger, sem cookies, formulários, conteúdo de postagem ou rede externa.
4. Incluir testes automatizados de sanitização, host/origin, limite de payload, revogação e pausa/parada.
5. Gerar ZIP distribuível e testar manualmente com Chrome/Chromium e sessão de Layout autorizada.

Estado: **ponte local nativa presente; extensão de navegador ausente nesta branch; fluxo ponta a ponta não validado**. Não orientar instalação ou declarar conexão pronta até a extensão estar versionada e passar pelos testes.


## Implementação inicial da extensão Chromium — 2027-01-01

A branch agora contém `apps/layout-camera/extension/` com Manifest V3, popup de conexão, service worker e script de conteúdo. O script só é injetado em páginas do Layout do Blogger e produz o envelope `blogger-layout-dom-inventory` exigido pelo Companion. A extensão:
- solicita a permissão de loopback somente após clique explícito;
- envia o nonce por deep link e aguarda aprovação do ID da extensão na janela do Companion;
- obtém o token local após aprovação e o mantém apenas em `chrome.storage.session`;
- coleta somente tags estruturais permitidas, rótulos limitados e estado expandido;
- limita a 300 nós e 96 KiB; não coleta cookies, inputs, valores de formulários, IDs, conteúdo de posts nem tokens;
- envia somente ao listener em `127.0.0.1:43127`, usando os headers CORS permitidos;
- oferece desconexão que limpa o estado de sessão local.

Foi adicionado `test/extension-bridge.test.js` para verificar contrato e limites. Isso comprova parte do comportamento local, não a integração real. Permanecem obrigatórios CI verde e teste manual com Companion, Chrome/Chromium e Layout real. A extensão não clica, não abre/fecha Gadgets, não publica e não altera Blogger.
