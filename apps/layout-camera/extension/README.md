# Extensão Chromium — ponte do Companion

## Estado
Primeira implementação versionada da extensão Manifest V3. O diagnóstico é somente leitura e restrito a `https://www.blogger.com/blog/layout`. A extensão não lê cookies, formulários, tokens, IDs privados, artigos ou configurações; não clica, não digita e não faz chamadas de escrita ao Blogger.

## Compatibilidade de navegador

Esta extensão Manifest V3 destina-se ao Chrome/Chromium de computador. O Google Chrome para Android (celular e Android TV) não oferece instalação de extensões tradicionais; não há procedimento de instalação desta pasta no Chrome Android. Para Android, use o fluxo do Companion nativo descrito em `../INSTALL-ANDROID.md`, depois que MediaProjection e a ponte Android forem implementados e testados.

## Instalação para desenvolvimento
1. Gere/instale o Companion desktop correspondente a esta mesma branch e abra uma inspeção ativa.
2. No Chrome/Chromium, abra `chrome://extensions` e ative o modo do desenvolvedor.
3. Use **Carregar sem compactação** e selecione esta pasta `extension`.
4. Abra o Layout do Blogger na mesma sessão autorizada.
5. Clique no ícone da extensão e depois em **Conectar ao Companion**.
6. Autorize a permissão local solicitada pelo navegador.
7. Confira o ID da extensão exibido pelo Companion. Só aprove se você iniciou o pareamento.
8. Volte à extensão e clique em **Enviar diagnóstico do Layout**.
9. Para encerrar, use **Desconectar** na extensão e encerre/pare a inspeção no Companion.

## Segurança e limites
- A permissão `http://127.0.0.1/*` é opcional e solicitada apenas pelo clique do usuário.
- O token local fica em `chrome.storage.session` e não é persistido em armazenamento permanente.
- A extensão só transmite o inventário estrutural permitido, limitado a 300 elementos e 96 KiB.
- O Companion precisa estar aberto, com sessão ativa e aprovação explícita do ID da extensão.
- A extensão não substitui a captura visual de tela e não aprova missões automaticamente.
- A ponte precisa de teste manual real no Chrome/Chromium; testes automatizados não comprovam a integração ponta a ponta.
- Para distribuir publicamente, ainda faltam revisão de segurança independente, assinatura/publicação na Chrome Web Store e instruções de atualização.

## Testes
Na pasta `apps/layout-camera`, execute `npm test`. O teste `extension-bridge.test.js` verifica o contrato, limites, sanitização e ausência de comandos de escrita.

- O botão **Desconectar** envia uma revogação autenticada ao Companion antes de limpar `chrome.storage.session`; o token local deixa de ser aceito imediatamente quando a ponte confirma a revogação.
