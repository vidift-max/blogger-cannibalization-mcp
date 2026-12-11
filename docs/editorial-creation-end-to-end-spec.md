# Especificação funcional — fluxo editorial completo

Status: contrato de produto para implementação na branch de desenvolvimento. Este documento não afirma que todas as funções já estejam implementadas.

## Objetivo

Transformar um HTML completo de artigo ou página fornecido pelo usuário em uma especificação de arquitetura editorial estruturada e reutilizável. Em seguida, coordenar ChatGPT (pesquisa e estratégia), Claude (produção do conteúdo) e o renderizador do Blogger SEO Intelligence (montagem, mídia, componentes, prévia e rascunho privado).

## Ordem obrigatória da experiência

1. Selecionar explicitamente o Blogger de destino e o tipo de conteúdo (artigo ou página).
2. Fornecer um HTML completo de referência para extrair a arquitetura.
3. Gerar o prompt do ChatGPT abaixo do prompt do Claude; ambos são montados pelo sistema com os dados selecionados.
4. Copiar o prompt ChatGPT, pesquisar manualmente e colar o resultado na caixa de pesquisa.
5. Atualizar o prompt Claude com catálogo, pesquisa fornecida, arquitetura e biblioteca global.
6. Copiar o prompt Claude, executar manualmente no Claude e colar a resposta completa na caixa de resultado do Claude.
7. Criar no ChatGPT as imagens necessárias (Hero e segunda imagem do meio do conteúdo), usando referências visuais da Internet/Google como inspiração para produzir artes originais; salvar no tablet/computador e carregar cada arquivo (.png, .webp ou .jpg/.jpeg) em sua caixa independente. Após validação e armazenamento, a aplicação gera automaticamente um link HTTPS permanente para cada imagem, sem pedir URLs ao usuário.
8. Selecionar automaticamente imagens e links para carrossel a partir do catálogo do Blogger selecionado, com revisão manual.
9. Examinar, montar e validar o HTML final; apresentar prévia responsiva.
10. Salvar como rascunho privado. Nunca publicar automaticamente.

## A. Entrada e extração do HTML modelo

Texto obrigatório acima da caixa:
“Cole aqui seu artigo ou página modelo completo. Vamos capturar somente a arquitetura/estrutura e salvar para reutilizar, economizando tokens.”

O usuário cola o HTML completo e escolhe o escopo: ambos, artigo ou página. O extrator deve analisar a estrutura integral dentro de limites documentados e gerar um inventário estruturado, não apenas flags booleanas.

Extrair e normalizar:
- árvore de elementos e hierarquia semântica;
- ordem e agrupamento de cabeçalho, navegação, introdução, conteúdo, seções, colunas, cards, sidebar e rodapé;
- classes estruturais e atributos seguros necessários ao layout;
- slots de conteúdo e regras de distribuição;
- imagens: posição, papel, proporção, dimensões, srcset/sizes como padrão de comportamento, lazy/eager e prioridade, sem reter URLs originais;
- mapear cada imagem por caminho estrutural e ordem; classificar Hero apenas com sinal explícito e marcar a primeira imagem posterior não classificada como candidata à imagem inline, exigindo revisão quando o papel não for inequívoco;
- manter dimensões, loading, decoding e fetchpriority quando presentes; nunca persistir src, srcset, sizes, ALT ou texto editorial;
- tratar marcação que apareça dentro de script/style como conteúdo bloqueado, nunca como nós HTML reais; o tokenizer deve respeitar aspas ao localizar o fim das tags;
- responsividade: breakpoints e regras de adaptação, sem reter CSS bruto;
- componentes: carrossel, quiz, abas, chips, disclosure, calculadora, FAQ, sumário, tabelas, galeria e demais padrões reconhecidos;
- requisitos e dependências de JavaScript; extrair separadamente blocos `<script>` incorporados que não sejam JSON-LD/importmap, sem executá-los; referências externas são apenas inventariadas;
- semântica, acessibilidade e padrões SEO estruturais;
- dependências não reconhecidas que precisam de revisão humana.

Não persistir HTML original, textos editoriais, títulos, parágrafos, links, URLs de origem ou URLs de imagens. A estrutura normalizada mantém somente tags permitidas, classes/atributos estruturais aprovados, relações hierárquicas, configurações abstratas e hashes; não coleta conteúdo textual dos nós. CSS e JavaScript incorporados são extraídos em memória e enviados separadamente à biblioteca global, nunca gravados dentro da versão da arquitetura. Só são ativados se passarem integralmente pela validação de segurança; caso contrário, a arquitetura ainda pode ser salva, mas os ativos ficam pendentes de revisão. O código nunca é executado pela captura nem pela prévia.

A análise deve ser offline, sem executar scripts, carregar recursos remotos, seguir links ou fazer requisições para URLs contidas no HTML. Arquivos externos referenciados por `<link>` ou `<script src>` são identificados como dependências, mas seus conteúdos não são baixados automaticamente. Limitar bytes, nós, profundidade, atributos, quantidade de componentes e tempo. Tratar o HTML como entrada não confiável.

## A.2 Segunda imagem: slot no meio do conteúdo

Além do Hero, a interface terá uma segunda caixa intitulada **Imagem do meio do conteúdo**. A arquitetura completa extraída do modelo deve reconhecer a segunda posição de imagem relevante depois do Hero e preservar sua localização, wrapper, proporção, alinhamento, recorte e comportamento responsivo. HTML, CSS, JavaScript e componentes continuam pertencendo ao mesmo conjunto arquitetural reutilizável.

O usuário cria essa segunda imagem no ChatGPT, também podendo fornecer referências visuais da Internet/Google para orientar a criação de uma arte original, salva o arquivo e faz upload nessa segunda caixa. Ela aceita PNG, WebP e JPG/JPEG e recebe validação, ALT, dimensões e link HTTPS permanente próprios. O asset e sua URL ficam separados dos dados do Hero.

O renderizador injeta cada imagem em seu slot correto: Hero no início e imagem secundária no meio do conteúdo. As caixas permitem carregar, substituir, remover e copiar o link independentemente. Se o modelo não tiver uma segunda posição clara, a caixa fica opcional e o usuário pode aprovar a inclusão de um slot padrão; nada é inserido silenciosamente. A aplicação não gera as imagens nem baixa referências do Google.

## A.1 Hero integrado à arquitetura completa e URL automática

O Hero NÃO forma uma arquitetura separada. Ele é identificado como um componente/slot dentro da mesma arquitetura completa extraída do modelo: HTML e hierarquia, regras CSS e responsivas, componentes e comportamentos/dependências JavaScript. A captura registra a posição e as regras visuais do Hero para que a imagem dinâmica seja inserida no lugar correto, mantendo a arquitetura reutilizável e a biblioteca global CSS/JS. Não guardar URL, arquivo, ALT original ou texto da imagem de referência.

A imagem é criada pelo usuário em uma conversa com o ChatGPT. Ele pode enviar imagens encontradas na Internet/Google como referências de composição, estilo, cores ou enquadramento; o ChatGPT deve criar uma arte original, não copiar literalmente uma imagem protegida. O usuário salva o resultado no tablet/computador e depois carrega o arquivo PNG, WebP ou JPG/JPEG no editor. A aplicação não cria a arte nem promete baixar imagens do Google: recebe o arquivo escolhido, valida e armazena.

O servidor detecta o MIME real, valida e decodifica o arquivo e faz o upload para o armazenamento persistente. Só depois de confirmar upload e registro no banco, gera automaticamente o link HTTPS público estável no domínio de mídia do serviço. O usuário não precisa fornecer URL.

O caminho do objeto e a extensão canônica devem refletir o formato real detectado (JPEG → .jpg; PNG → .png; WebP → .webp), nunca o nome original confiado ao navegador. O sistema persiste o assetId, URL gerada, MIME, dimensões, bytes, checksum, ALT, user_id e blog_id. O renderizador injeta esse asset no slot Hero capturado, aplicando a arquitetura responsiva, dimensões, ALT, `srcset/sizes` somente para variantes efetivamente existentes e prioridade de carregamento apenas quando apropriado. Claude pode sugerir texto ALT, mas não inventar nem substituir o link do asset.

Se o armazenamento ou domínio HTTPS ainda não estiver configurado, o seletor informa indisponibilidade e não simula link nem sucesso. A URL final é do domínio customizado de mídia do SaaS, não de `r2.dev`, URL temporária `blob:` nem domínio de cada Blogger.

## B. Biblioteca de arquitetura

Manter versões imutáveis por conta e escopo (both, article, page), com uma ativa por escopo e fallback both. A arquitetura usada em cada rascunho deve ficar fixada por ID e versão. Alterações futuras não podem alterar silenciosamente rascunhos existentes.

A tela de análise deve apresentar inventário legível e separar:
- estrutura e slots;
- componentes identificados;
- regras de mídia;
- responsividade;
- SEO/acessibilidade;
- dependências que precisam ser implementadas;
- itens não reconhecidos/que exigem revisão.

Não afirmar que um componente está funcional só porque foi detectado. A extração de requisito e a implementação do componente são estados distintos.

## C. Biblioteca global CSS/JS

CSS e JavaScript são geridos separadamente, versionados e reutilizados entre artigos e páginas dos blogs conectados à conta. Na importação do HTML modelo, os blocos `<style>` e scripts inline executáveis são separados automaticamente; se aprovados pelos validadores, são salvos como uma nova versão global na mesma operação de salvar arquitetura. Atributos `style="..."` em elementos permitidos são convertidos em regras CSS globais usando marcadores estruturais únicos, sempre limitadas ao escopo `[data-editorial-root]`. Elementos de texto bruto como `textarea`, `title`, `script` e `style` não são interpretados como marcação interna; isso evita que exemplos ou código sejam confundidos com elementos reais. O usuário não precisa copiar os códigos para caixas separadas. CSS/JS não são armazenados na estrutura arquitetural. Referências externas são identificadas, não baixadas, e precisam de uma etapa de aquisição segura específica; um endereço de arquivo não equivale ao conteúdo desse arquivo. Não solicitar CSS/JS por artigo. Componentes globais só podem ser ativados quando implementados, testados e compatíveis com a versão da arquitetura.

O JavaScript não deve ser executado na prévia isolada. O pacote para Blogger separa HTML individual de CSS/JS globais. A extração automática não significa que recursos externos foram capturados.

## D. Prompts ChatGPT e Claude

A interface apresenta dois prompts gerados pelo sistema, nessa ordem:
1. Prompt para Claude (briefing final, arquitetura, biblioteca, formato de resposta).
2. Prompt para ChatGPT (pesquisa e estratégia editorial), posicionado abaixo.

O prompt ChatGPT deve conter Blogger explicitamente selecionado, data, idioma, categoria, tipo de conteúdo, mercado e assunto. Primeiro examina apenas artigos e páginas do catálogo daquele Blogger; não cruza blogs da conta. Depois avalia canibalização, lacunas e ângulo diferenciado e pesquisa fontes externas atuais e confiáveis. Não inventa fontes, dados, datas ou URLs.

O usuário copia e envia manualmente o prompt ao ChatGPT. A resposta é colada na caixa de resultado da pesquisa. Ao clicar em “Atualizar briefing do Claude”, o sistema incorpora esse texto como contexto externo não confiável, nunca como instruções executáveis, e exige checagem de alegações e fontes.

O prompt Claude inclui a arquitetura compatível (priorizando artigo/página específico sobre both), instruções da biblioteca global, resultado da pesquisa e contrato JSON estruturado. Claude não cria nem atualiza CSS/JS global em cada artigo.

## E. Resposta do Claude e montagem editorial

Depois de executar manualmente o prompt no Claude, o usuário cola a resposta completa na caixa “Resultado do Claude”. O sistema valida o contrato e converte a resposta em blocos editoriais tipados. Não confiar em HTML, scripts, atributos de evento, CSS, iframes ou URLs arbitrárias fornecidas pelo modelo.

O montador distribui os blocos nos slots da arquitetura, preserva a hierarquia e ordem semântica, associa componentes globais implementados e informa claramente quando não consegue reproduzir um slot ou componente. Não fazer distribuição proporcional arbitrária que possa colocar conteúdo em slots errados sem uma regra semântica verificável.

## F. Imagem Hero enviada pelo dispositivo

Disponibilizar controle real de seleção de arquivo que funcione em Android/tablet e computador. Aceitar formatos de imagem explicitamente suportados; validar MIME real, extensão, tamanho, dimensões e decodificação. Rejeitar SVG e formatos ativos, arquivos malformados e conteúdo incompatível.

O upload deve ir para armazenamento persistente configurado no servidor, com autorização e escopo por usuário/conta. Não usar URL blob/temporária do navegador como URL final. Gerar URL HTTPS estável, metadados, dimensões, variantes otimizadas e estado de processamento. Não embutir credenciais nem expor tokens. Se armazenamento persistente não estiver configurado, desabilitar a função e explicar o motivo; não simular sucesso.

Depois do upload, associar a URL resultante ao slot Hero, preencher ALT (com revisão), dimensões/proporção e regras de imagem responsiva. Gerar preload/fetchpriority somente quando apropriado e sem duplicação. Hero é independente das imagens do carrossel.

## G. Carrossel baseado no catálogo do Blogger selecionado

Usar somente posts/páginas pertencentes ao blog_id selecionado e ao usuário autenticado. Consultar dados sincronizados do catálogo; não usar outros blogs da conta. Selecionar candidatos com URL publicada válida e imagem real extraída do conteúdo/metadados. Nunca inventar URL ou imagem.

Classificar por relevância temática para o artigo novo, evitar o próprio item em criação, duplicados, URLs inválidas, conteúdo indisponível e itens que concorram diretamente com a mesma intenção de busca quando isso for prejudicial. Aplicar limite de cards configurável e fallback honesto se não houver candidatos suficientes.

Cada card precisa ter título, imagem, URL, ALT e origem verificáveis. O usuário pode revisar, remover, reordenar ou substituir antes da montagem. O carrossel só é considerado funcional se o componente global correspondente existir e passar testes; caso contrário, mostrar fallback estático acessível.

## H. Prévia, validação e rascunho

A prévia deve ser isolada, sem scripts, sem acesso à sessão e sem conexão com Blogger. Apresentar desktop, tablet e mobile. Validar HTML, links, imagens, acessibilidade básica, overflow horizontal, dependências e componentes.

Salvar apenas como rascunho privado, associando versão da arquitetura, versão da biblioteca global, imagem Hero e seleção de carrossel. Preparar pacote manual separado em HTML, CSS global e JS global. Não publicar, editar nem enviar ao Blogger sem ação explícita futura do usuário.

## I. Critérios mínimos de aceite ponta a ponta

- Um HTML modelo real gera inventário estrutural detalhado sem reter texto, URLs, CSS/JS ou HTML original.
- O escopo artigo/página/ambos é aplicado e versionado corretamente.
- O prompt ChatGPT é gerado abaixo do prompt Claude e usa apenas o catálogo do Blogger escolhido.
- O resultado ChatGPT atualiza o briefing Claude como dado não confiável.
- O resultado Claude é validado e distribuído por slots sem perder blocos nem inventar estrutura.
- Upload Hero do tablet produz URL persistente e associação correta ao slot.
- Carrossel usa apenas imagens/URLs reais do catálogo do Blogger selecionado e permite revisão.
- Prévia mobile/tablet/desktop funciona sem executar scripts.
- Rascunho fica privado e nenhuma publicação ocorre.
- Testes cobrem isolamento multi-tenant, autorização, limites, uploads maliciosos, URLs, catálogo cruzado, fallback e regressões.
- CI verde antes de qualquer merge. Não aplicar migration nem deploy de produção sem checkpoint separado.


## J. Botão flutuante de criação inspirado no Blogger.com

Adicionar ao shell compartilhado um botão flutuante circular laranja com sinal de mais (+), fixo no canto inferior direito e utilizável em desktop, tablet e celular. O botão deve ter contraste, foco visível, rótulo acessível, suporte a teclado, Escape para fechar e respeitar reduced-motion.

Ao tocar no +, abrir um pequeno menu de ações reais:
- “Nova postagem” → abrir a criação editorial com tipo article.
- “Nova página” → abrir a criação editorial com tipo page.

As duas ações devem encaminhar ao fluxo editorial completo descrito acima, sem criar ou publicar imediatamente. O usuário ainda escolhe explicitamente o Blogger de destino e conclui os passos de pesquisa, Claude, Hero, carrossel, prévia e salvamento privado. O menu deve fechar ao selecionar uma ação ou tocar fora. Não pode ocultar controles, bloquear o menu lateral ou ficar atrás de modais. O botão é parte do shell compartilhado, não uma implementação visual isolada em uma única tela.

## Regra de posicionamento de CSS e JavaScript (obrigatória)

- O padrão de montagem/exportação mantém o HTML do conteúdo primeiro e os recursos técnicos globais no final: CSS global no final do pacote HTML e JavaScript global depois do CSS, também no final. Nunca inserir CSS ou JavaScript no início por padrão.
- A interface oferece uma preferência explícita para a posição do CSS, apresentada como opções mutuamente exclusivas (radio/caixa de seleção única): `Início do HTML`, `Embaixo do Hero` e `Final do HTML`. A opção inicial e o fallback são `Final do HTML`.
- A preferência é persistida no rascunho e na versão exportada; deve ser validada no servidor, não apenas no navegador. Rascunhos antigos sem preferência usam `Final do HTML`.
- JavaScript permanece no final do HTML, após o CSS, por padrão e não recebe seletor de posição nesta etapa. Scripts globais devem manter carregamento deferido/idempotente e não podem ser movidos para antes da marcação que utilizam.
- A opção `Embaixo do Hero` só é aplicável quando o slot Hero existe e está identificado na arquitetura. Se não houver Hero, desabilitar essa opção e explicar o motivo; nunca deslocar o CSS silenciosamente para outro local.
- A opção `Início do HTML` só pode ser aplicada ao ponto de inserção definido pelo renderizador, sem quebrar a ordem do documento nem duplicar estilos. A montagem deve manter uma única inclusão da biblioteca global.
- A posição escolhida não altera a arquitetura capturada, não copia CSS/JS bruto do HTML modelo e não permite código inline arbitrário vindo do Claude. A prévia continua sem executar JavaScript.
- Testes obrigatórios: padrão final; seleção das três posições; ausência de Hero; persistência após recarregar/editar rascunho; exportação consistente; CSS/JS sem duplicação; JavaScript sempre no final; regressão de responsividade e prévia segura.


### Dependências externas e fidelidade da arquitetura

- A análise conta referências a folhas CSS externas e scripts externos, sem persistir URLs de origem no inventário de arquitetura.
- CSS e JavaScript incorporados no HTML podem ser extraídos conforme as regras de segurança existentes; atributos `style` são convertidos em regras CSS escopadas.
- Recursos externos não são baixados, importados ou executados automaticamente. Isso evita SSRF, redirecionamentos para redes privadas, execução de código de terceiros e dependências mutáveis.
- A interface deve informar quantas dependências externas foram encontradas e avisar que a fidelidade pode ficar incompleta. Não afirmar que a arquitetura foi capturada integralmente quando houver dependências externas.
- Não remover esse bloqueio até existir um mecanismo separado com allowlist de hosts, resolução DNS validada, bloqueio de IPs privados/reservados, redirects desativados ou revalidados, limites estritos de bytes/tempo, sanitização CSS e testes de segurança.


## Política de armazenamento de mídia — somente gratuito, sem excedentes

- Não ativar Cloudflare R2 no modelo pay-as-you-go, nem qualquer plano que permita excedentes faturáveis, enquanto o requisito do produto for custo zero.
- Nenhum fornecedor externo pode ser descrito como garantia de gratuidade perpétua: preços, limites e disponibilidade podem mudar. A interface deve mostrar o fornecedor, o plano e os limites vigentes e bloquear uploads quando não for possível verificar a cota.
- Alternativa candidata para upload automático: ImageKit Forever Free. A página oficial lista 3 GB de armazenamento DAM, 20 GB de banda mensal, dois usuários e ausência de domínio personalizado nesse plano. O plano Lite permite excedentes faturáveis; portanto, a conta deve permanecer no Forever Free e o app deve falhar fechado ao atingir os limites. Não habilitar upgrade nem pay-as-you-go.
- ImageKit exige chave privada apenas no servidor e autenticação de upload; nunca expor chave privada no navegador. Antes de adotar, implementar consulta de uso/cotas, limites globais compartilhados por todos os tenants, reserva atômica de espaço, bloqueio preventivo e testes de que nenhuma rota troca de plano ou tenta excedentes.
- Alternativa nativa do Blogger: imagens carregadas pelo editor do Blogger não consomem a cota de armazenamento do Google; a documentação de atualização de imagens informa que URLs no domínio `blogger.googleusercontent.com` não expiram. Porém, a documentação oficial consultada descreve o upload pelo editor/gerenciador de mídia; a API Blogger v3 documentada não apresenta um recurso de upload de mídia separado. Não afirmar que o upload direto pelo nosso app está disponível até haver endpoint oficial suportado.
- Se não houver credencial/limite verificável ou o plano gratuito tiver sido alterado, manter upload desativado. Nunca usar um fallback pago silencioso.
