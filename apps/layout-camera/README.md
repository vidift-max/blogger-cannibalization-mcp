# Câmera do Layout — aplicativo companion

Aplicativo independente Tauri 2, separado da página da plataforma e da extensão do navegador.

## Agente de Inspeção Inteligente

O contrato inicial do agente, suas ferramentas MCP propostas, limites de segurança e etapas de validação estão em [docs/layout-inspection-agent.md](../../docs/layout-inspection-agent.md). Essa especificação ainda não significa que o agente ou o controle automático estejam operacionais.

## Compatibilidade de testes Android (temporária)\n\nAlvos definidos para a rodada de testes: Google Chrome no celular Android e Google Chrome no Android TV X Plus. A interface web do Companion recebeu alvos de toque maiores e foco visível para navegação por controle remoto/teclado em telas grandes. Isso é apenas preparação visual: não comprova captura de tela Android. O adaptador nativo MediaProjection, a integração do ciclo de vida Android, o APK assinado e os testes em dispositivos reais continuam pendentes.\n\n**Limite do navegador:** o Google Chrome para Android não oferece instalação de extensões tradicionais de desktop. Portanto, `extension/` não pode ser instalada diretamente no Chrome do celular nem no Chrome do X Plus. A extensão Manifest V3 permanece destinada a Chrome/Chromium de desktop. Para Android, o fluxo deverá usar o Companion nativo e uma ponte própria iniciada pelo usuário; não será apresentado como extensão instalada no Chrome.\n\n## Estado desta entrega

Esta é a primeira estrutura executável do aplicativo desktop. Ela contém:
- janela própria, compacta e flutuante sobre o navegador no desktop; pode ser movida pela barra superior e o navegador continua clicável fora da área ocupada pela câmera;
- explicação inicial antes de abrir o visor;
- recebe todas as missões reais produzidas pelo XML/plataforma por protocolo de link próprio; o link leva apenas um código aleatório de uso único, válido por 2 minutos, e a lista completa é recuperada por HTTPS, sem truncar em 30 missões;
- atalho para abrir o Layout do blog selecionado no navegador padrão sem fechar a câmera;
- pedido explícito de permissão para compartilhar uma tela/janela;
- visor com moldura, instrução sequencial, zoom e botão de captura estática;
- modo manual disponível; modo automático desabilitado;
- gravação local das imagens em IndexedDB e progresso da missão em armazenamento local;
- proteção do botão X nativo: solicita confirmação antes de fechar e preserva imagens/progresso;
- ao minimizar, encerra o compartilhamento de tela e exige nova autorização ao retornar;
- recuperação de imagens salvas no IndexedDB caso o processo tenha sido interrompido antes de gravar o progresso da missão; a recuperação só associa arquivos da mesma sessão e missão, sem apagar capturas.
- confirmação do usuário separada da validação.

## Pré-análise local gratuita

O companion agora executa uma verificação técnica local de cada imagem, sem enviar pixels a um serviço de IA: resolução, brilho médio, variação tonal e sinais simples de conteúdo visível. Alertas de imagem escura, quase uniforme ou com baixa resolução são mostrados ao usuário, e a cópia local é preservada.

Essa verificação **não reconhece Gadgets, não interpreta o conteúdo do Blogger, não comprova cobertura da missão e não aprova automaticamente uma área**. A missão permanece aberta até existir um validador visual semântico local, gratuito e testado. Nenhuma API paga é chamada.

## Limitações que permanecem abertas

- A pré-análise técnica local e gratuita verifica resolução, brilho e variação tonal, mas não interpreta o conteúdo do Blogger nem valida cobertura semântica. O validador visual semântico local ainda não está disponível. A integração paga permanece desligada; nenhuma missão é aprovada automaticamente.
- Após a confirmação explícita de uma missão, o app envia as imagens à galeria privada por HTTPS usando uma autorização temporária, limitada a um blog/inspeção, usada para upload e validação visual e válida por 15 minutos. O aplicativo troca o código de uso único por HTTPS; o token fica apenas em memória; as cópias locais permanecem preservadas.
- As migrations 043, 044 e 045 armazenam as missões temporárias, removem o teto fixo de 30 missões e persistem os resultados de validação visual. Enquanto as migrations necessárias não forem aplicadas, a plataforma bloqueia a emissão e mantém a opção local.
- Após a IA aprovar todas as missões, o app fecha automaticamente. A plataforma consulta o estado privado, recupera as imagens e monta diretamente a terceira janela (Resumo), mostrando somente os pontos de atenção e as respectivas evidências. Esse fluxo está implementado e coberto por testes de CI, mas ainda não foi validado em execução real com o app nativo e o navegador.
- A captura depende de suporte a `getDisplayMedia` no WebView e de autorização do sistema; precisa ser validada em cada desktop suportado. O envio usa um comando nativo Rust/reqwest para evitar depender de cookies do navegador ou permissões CORS do WebView. O atalho externo usa o plugin Opener com escopo limitado a `https://www.blogger.com/**`.
- A janela flutuante ainda ocupa a área onde aparece. O usuário pode clicar no navegador fora dela; clicar através da própria janela (click-through) ainda não foi implementado.
- O protocolo de abertura por link está configurado para Android, mas o adaptador Android tablet/MediaProjection ainda não foi criado nem testado.
- O fechamento pelo botão X do sistema agora passa por confirmação e o app tenta preservar arquivos/estado; a recuperação real de encerramento, queda do processo e reinicialização ainda precisa ser testada no pacote nativo.

## Desenvolvimento

```sh
cd apps/layout-camera
npm install
npm run dev
```

Para compilar a interface: `npm run build`.

Para empacotar com Tauri 2, instale Rust e os pré-requisitos nativos do seu sistema e execute o Tauri CLI na pasta do aplicativo. O binário não é produzido por esta etapa de validação web.


## Instalação Android e distribuição

Consulte [INSTALL-ANDROID.md](./INSTALL-ANDROID.md). A plataforma deverá oferecer o instalador somente depois de existir um pacote Android real, assinado e testado. O protocolo de deep link Android, por si só, não significa que já exista um APK instalável.

## Observação estrutural do Layout e ponte local

A plataforma tem um endpoint autenticado para receber inventários DOM sanitizados do Layout, vinculado ao mesmo usuário, blog, execução e fingerprint do Companion. A migration 048 cria o armazenamento privado; ela não é aplicada automaticamente.

Foi adicionada uma ponte local autenticada entre a extensão e o Companion:
- listener limitado a `127.0.0.1:43127`, iniciado apenas após uma inspeção válida;
- permissão de loopback solicitada pela extensão somente quando o usuário toca em **Conectar ao Companion**;
- pareamento por deep link com nonce e aprovação explícita do ID da extensão dentro do Companion;
- nonce de pareamento consumido na primeira entrega do token; pedido pendente expira em 2 minutos e autorização local aprovada expira em 15 minutos;
- token local separado, mantido na sessão da extensão; o token da plataforma permanece no Companion;
- transporte limitado aos endpoints locais de pareamento e envio do inventário, com origem exata da extensão e payload máximo de 96 KiB;
- o Companion encaminha a observação ao endpoint HTTPS, que repete a sanitização e valida os vínculos de usuário/blog/execução/fingerprint e o estado remoto.

O arquivo JSON continua disponível como alternativa. A ponte foi implementada no código, mas precisa concluir CI nativa e teste manual em navegador real antes de ser considerada operacional. Ela não executa cliques, não abre/fecha Gadgets e não altera o Blogger.
