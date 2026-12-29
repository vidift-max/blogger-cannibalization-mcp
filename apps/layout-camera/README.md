# Câmera do Layout — aplicativo companion

Aplicativo independente Tauri 2, separado da página da plataforma e da extensão do navegador.

## Estado desta entrega

Esta é a primeira estrutura executável do aplicativo desktop. Ela contém:
- janela própria do aplicativo;
- explicação inicial antes de abrir o visor;
- atalho para abrir o Blogger no navegador padrão sem fechar a câmera;
- pedido explícito de permissão para compartilhar uma tela/janela;
- visor com moldura, instrução sequencial, zoom e botão de captura estática;
- modo manual disponível; modo automático desabilitado;
- gravação local das imagens em IndexedDB e progresso da missão em armazenamento local;
- confirmação do usuário separada da validação.

## Limitações que permanecem abertas

- O provedor de análise visual ainda não está ligado. Confirmar uma área não aprova a missão nem libera a seguinte.
- A integração de retorno seguro para a terceira janela da plataforma ainda não foi implementada.
- A captura depende de suporte a `getDisplayMedia` no WebView e de autorização do sistema; precisa ser validada em cada desktop suportado. O atalho externo usa o plugin Opener com escopo limitado a `https://www.blogger.com/**`.
- Esta janela ainda não implementa uma sobreposição transparente click-through. O usuário pode alternar entre o navegador e o aplicativo; interação simultânea através da janela do app não está validada.
- O adaptador Android tablet/MediaProjection ainda não foi criado.
- Fechar o app preserva os arquivos e o estado no armazenamento local deste WebView, mas recuperação real precisa ser testada no pacote nativo.

## Desenvolvimento

```sh
cd apps/layout-camera
npm install
npm run dev
```

Para compilar a interface: `npm run build`.

Para empacotar com Tauri 2, instale Rust e os pré-requisitos nativos do seu sistema e execute o Tauri CLI na pasta do aplicativo. O binário não é produzido por esta etapa de validação web.
