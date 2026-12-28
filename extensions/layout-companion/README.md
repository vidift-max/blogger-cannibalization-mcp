# Diagnóstico local do Layout do Blogger

Protótipo de extensão Chromium Manifest V3 para inventariar a estrutura visível da página oficial de Layout do Blogger.

## Escopo desta versão

- Inspeção somente leitura, iniciada por clique explícito em **Examinar esta aba**.
- Permissões declaradas: `activeTab` e `scripting`.
- Allowlist rígida: somente HTTPS em `www.blogger.com/blog/layout`.
- Registra metadados de landmarks, títulos, controles, atributos ARIA e iframes.
- Exporta JSON localmente pelo próprio navegador.
- Não envia dados à rede, não lê cookies/tokens/campos de formulário, não clica em controles e não altera o Blogger.

## Instalação de desenvolvimento (desktop Chromium)

1. Abra a página de extensões do navegador.
2. Ative o modo de desenvolvedor.
3. Escolha **Carregar sem compactação** e selecione esta pasta.
4. Abra o Layout do Blogger em uma aba.
5. Clique no ícone da extensão e depois em **Examinar esta aba**.
6. Baixe o JSON e revise-o antes de compartilhá-lo.

Este protótipo não está publicado na loja e não foi testado em navegador real. Não presumir compatibilidade com Chrome Android ou tablets. A versão atual é apenas uma sonda de diagnóstico; não abre/fecha Gadgets e não captura imagens.

## Próxima etapa

Revisar um diagnóstico obtido em uma sessão real do Blogger, identificar os controles e cartões de Gadget observados e só então desenhar seletores e automações específicos. Elementos ambíguos devem interromper o modo automático e devolver o usuário ao modo Manual.
