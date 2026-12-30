# Diagnóstico do Layout — extensão Chromium

## Compatibilidade e estado
Extensão Manifest V3 para navegadores Chromium de desktop. O Chrome Android padrão não oferece suporte a extensões; não declarar compatibilidade com Android ou tablet sem teste em navegador compatível.

A extensão é somente leitura. Ela inventaria elementos estruturais, cabeçalhos, controles ARIA e iframes do Layout oficial do Blogger. Não clica, não abre/fecha Gadgets, não captura pixels e não altera o Blogger.

## Carregar para desenvolvimento
1. Abra `chrome://extensions` no Chrome/Chromium desktop.
2. Ative o modo do desenvolvedor.
3. Escolha **Carregar sem compactação** e selecione esta pasta `extensions/layout-companion`.
4. Abra o Layout do blog no domínio oficial `https://www.blogger.com/blog/layout`.
5. Toque no ícone da extensão e escolha **Examinar esta aba**.

## Enviar ao Companion sem selecionar arquivo
1. Inicie primeiro uma inspeção válida na Câmera do Layout e deixe o Companion aberto.
2. Na extensão, toque em **Conectar ao Companion**.
3. O navegador solicita a permissão opcional para acessar somente o endereço local `127.0.0.1`. Conceda-a apenas se iniciou essa conexão.
4. O Companion abre e mostra o ID da extensão. Confira que você acabou de iniciar o pareamento e toque em **Autorizar esta extensão**.
5. Volte à extensão e toque em **Enviar diagnóstico ao Companion**.
6. O Companion encaminha o inventário ao endpoint HTTPS autenticado. A extensão nunca recebe o token da plataforma.

A autorização local fica na sessão atual do navegador. Se a inspeção for encerrada, parada ou substituída, conecte novamente.

## Alternativa manual
Se o Companion não estiver disponível, use **Salvar JSON como alternativa manual**. No Companion, escolha **Importar diagnóstico da extensão** e selecione o arquivo salvo. O arquivo não é apagado pela extensão.

## Segurança
- Permissões: `activeTab`, `scripting` e `storage`.
- A permissão de host `http://127.0.0.1/*` é opcional e solicitada somente após clique explícito.
- Sem cookies, permissões de conta, tokens Google/MCP ou acesso a hosts externos.
- O inventário é limitado a 300 nós e 96 KiB; dados sensíveis conhecidos são redigidos e o servidor sanitiza novamente.
- O transporte local aceita somente pareamento e envio de observação, com origem exata da extensão e token local temporário.
- O pedido de pareamento expira em 2 minutos; após aprovação, o nonce só pode entregar o token uma vez e a autorização local expira em 15 minutos. Para reconectar, inicie um novo pareamento.
- O token de acesso à plataforma permanece no Companion.
- A extensão não automatiza Gadgets nem executa comandos de edição.

## Validação ainda necessária
A CI automatizada verifica sintaxe, limites, permissões e contrato de transporte. Ainda é necessário instalar a extensão em Chrome/Chromium desktop, abrir uma sessão real do Blogger, testar o pareamento e revisar um inventário real antes de considerar a integração operacional.
