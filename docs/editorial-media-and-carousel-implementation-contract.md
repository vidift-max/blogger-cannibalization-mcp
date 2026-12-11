# Contrato de implementação — Hero upload e carrossel editorial

Este contrato orienta a implementação na branch de desenvolvimento. Não declara endpoints ou armazenamento como existentes.

## 1. Hero: arquitetura visual e fluxo de mídia

### Hero integrado à arquitetura completa (obrigatório)
- O Hero NÃO é uma arquitetura independente. Ele é um componente/slot identificado dentro da mesma arquitetura editorial completa capturada e reutilizada: estrutura HTML, regras CSS/responsivas, dependências e comportamento JavaScript, componentes e hierarquia visual. O registro do Hero é apenas a identificação do ponto onde a imagem dinâmica será inserida dentro desse conjunto.
- A captura do HTML modelo deve identificar e salvar o Hero dentro da arquitetura completa: posição na hierarquia, wrapper, proporção/aspect ratio, largura máxima, comportamento responsivo, alinhamento/foco da imagem, `object-fit`, regras de recorte, cantos/bordas, legenda quando estruturalmente prevista, prioridade de carregamento e relação com título/intro.
- Capturar a estrutura semântica necessária (`figure`, `picture`, `img`, `source` e atributos estruturais permitidos) e os padrões de responsividade (`srcset`, `sizes`, breakpoints) como configuração abstrata. Não guardar a URL, o nome, o texto alternativo ou o binário da imagem que existia no HTML modelo.
- O Hero deve ter slot de dados próprio, integrado ao contrato da arquitetura completa do Claude/renderizador: assetId, URL pública persistente, ALT, largura, altura, MIME e metadados responsivos. O Claude não deve inventar a URL nem substituir o asset escolhido pelo usuário.
- Na montagem, o renderizador injeta a imagem carregada no slot Hero da arquitetura salva e produz o HTML responsivo correspondente. Deve definir width/height para reservar espaço, `alt` obrigatório, `srcset/sizes` quando houver variantes reais, e prioridade alta/eager/fetchpriority apenas para o Hero acima da dobra. Não inventar variantes que não foram geradas.
- Se a arquitetura modelo não tiver Hero identificável, oferecer um componente Hero padrão responsivo e registrá-lo como slot explícito, sem modificar silenciosamente a arquitetura salva.

### Segundo slot de imagem no meio do conteúdo
- Além do campo de upload Hero, a interface terá uma segunda caixa independente, identificada como **Imagem do meio do conteúdo**, para carregar a segunda imagem prevista no modelo.
- A extração da arquitetura completa deve identificar a segunda posição visual de imagem relevante no fluxo do artigo/página (após o Hero), sua seção/wrapper, proporção, largura, alinhamento, recorte, comportamento responsivo, legenda estrutural e política de carregamento. Esse slot permanece integrado ao mesmo HTML/CSS/JavaScript e à mesma versão de arquitetura; não cria uma arquitetura paralela.
- A segunda caixa recebe seu próprio arquivo PNG, WebP ou JPG/JPEG, ALT e estado de upload. O backend valida e armazena o arquivo independentemente do Hero e gera uma URL HTTPS permanente própria após confirmar armazenamento e persistência.
- O registro do rascunho deve manter referências separadas, por exemplo `heroAssetId` e `inlineImageAssetId`, sempre vinculadas ao mesmo usuário e Blogger selecionado. A URL do Hero nunca pode ser confundida com a URL da imagem do meio.
- O renderizador injeta cada asset no slot correspondente da arquitetura capturada. A imagem do meio não deve ser movida para o Hero nem para outro ponto. Aplicar dimensões, ALT e responsividade; usar carregamento lazy para imagem abaixo da dobra quando apropriado.
- A interface permite substituir/remover cada imagem sem alterar a outra nem perder o restante do formulário. Se a arquitetura não tiver uma segunda posição identificável, mostrar o segundo campo como opcional e oferecer inserção explícita de um slot padrão revisável; não inserir silenciosamente.
- Quotas e limites de upload devem considerar a soma dos dois arquivos e continuar sujeitos aos limites por usuário e globais.

### Criação da imagem no ChatGPT e carregamento na aplicação
- A imagem Hero é criada pelo usuário em uma conversa com o ChatGPT, fora do editor do Blogger SEO Intelligence. O usuário pode fornecer referências visuais encontradas na Internet/Google para orientar composição, paleta, enquadramento, estilo e assunto; o pedido deve resultar em uma imagem original, sem copiar literalmente imagens protegidas.
- Depois de gerar a imagem no ChatGPT, o usuário salva o arquivo no tablet/computador e faz o upload no campo Hero da aplicação.
- O editor não deve prometer que a aplicação gera a arte nem que busca/baixa automaticamente imagens do Google. O papel da aplicação é receber o arquivo escolhido, validar, armazenar e gerar o link permanente.
- A imagem enviada preenche o slot Hero dentro da arquitetura completa já capturada. Não cria uma segunda arquitetura, não substitui CSS/JS global e não pede ao Claude para inventar uma URL.

### Geração automática do link permanente (regra obrigatória)
- O usuário pode selecionar um arquivo `.png`, `.webp` ou `.jpg` (incluindo JPEG com extensão `.jpeg`, se suportado pelo seletor). A extensão original não determina confiança: o servidor detecta o formato real pelo conteúdo, valida e decodifica a imagem.
- Depois de validar e concluir o upload persistente no armazenamento configurado, o backend gera automaticamente uma URL pública HTTPS estável usando o domínio customizado configurado e uma chave de objeto aleatória/única. A URL é criada para qualquer um dos formatos aceitos; o usuário não precisa fornecer, montar ou copiar link manualmente.
- A chave/URL usa extensão canônica coerente com o MIME efetivamente detectado (por exemplo, `.jpg` para JPEG, `.png` para PNG e `.webp` para WebP), não a extensão declarada pelo navegador. Se a extensão não corresponder ao conteúdo, rejeitar ou normalizar de forma segura; nunca confiar no nome original.
- O link só é devolvido e persistido depois que o objeto foi gravado e confirmado e o registro do asset foi salvo. Em falha de upload/DB, não devolver URL utilizável nem indicar sucesso.
- A URL permanente deve ser guardada junto ao asset e associada ao usuário e ao Blogger selecionado. Ao salvar o rascunho, o servidor resolve o assetId e usa a URL registrada; não aceita uma URL livre enviada pelo browser ou pelo Claude.
- A URL final será do domínio HTTPS de mídia configurado para o SaaS, não do domínio de cada Blogger e não de `r2.dev`. O endereço público definitivo depende da configuração futura do domínio customizado Cloudflare.

## 1.1 Rotas e persistência planejadas

### Estado de configuração
- O backend consulta a configuração R2 exclusivamente por variáveis de ambiente.
- Sem configuração válida, o endpoint de status informa `available: false`; a interface desabilita o seletor e explica que o armazenamento ainda não foi configurado.
- Nunca aceitar credenciais, endpoint R2 ou URL pública enviados pelo navegador.
- Nunca usar `r2.dev`, disco local do Render, URL `blob:` ou URL `data:` como destino persistente.

### Rotas planejadas
- `GET /api/editorial/media/status`: autenticado; retorna somente disponibilidade, limites e formatos aceitos. Não expõe conta, bucket, access key, secret, endpoint de assinatura ou detalhes internos.
- `POST /api/editorial/media/hero`: autenticado + CSRF; recebe multipart com um único arquivo e campos `blogId` e `alt`.
- A segunda imagem usa a mesma validação/armazenamento seguro em uma operação identificada como slot `inline` (ou endpoint equivalente), sem compartilhar assetId ou URL com o Hero.
- A rota deve confirmar que `blogId` pertence a `req.user.id` antes de consumir o upload ou criar qualquer objeto.
- O upload deve ser limitado no parser multipart (5 MiB no máximo), com limite de uma parte de arquivo, limite de campos e rejeição de campos inesperados.
- Validar extensão apenas como informação auxiliar; decidir o MIME pelo conteúdo real. Aceitar somente JPEG, PNG e WebP. Rejeitar SVG, GIF, HTML, arquivos poliglotas conhecidos e formatos não reconhecidos.
- Exigir decodificação real da imagem no servidor, limites de largura/altura e de pixels totais, para reduzir risco de imagem truncada, decompression bomb e payload malformado. A validação não pode se limitar ao magic byte.
- Normalizar o nome do objeto no servidor com identificador aleatório; nunca incorporar caminho ou nome original fornecido pelo usuário.
- Criar chave opaca e segregada por usuário e Blogger. O vínculo persistido deve conter pelo menos user_id, blog_id, object_key, URL pública HTTPS validada, MIME detectado, bytes, largura, altura, ALT, checksum e timestamps.
- Aplicar limites por usuário e globais antes do PUT. A aplicação deve parar de aceitar novos uploads quando o limite interno for atingido; não depender de cobrança/limites externos do provedor.
- Fazer PUT apenas no backend, com credenciais secretas do servidor. Não devolver assinatura nem URL de upload ao navegador.
- Em falha de persistência após PUT, tentar remover o objeto órfão; se a remoção falhar, registrar o objeto para reconciliação sem expor dados sensíveis.
- Só retornar sucesso depois do PUT e do vínculo persistente concluídos. Não simular sucesso.
- Resposta deve conter assetId, URL HTTPS estável, ALT, dimensões e MIME; não retornar segredo nem caminho interno.

### Vínculo no rascunho
- Ao salvar/atualizar rascunho, validar assetId com a combinação exata de user_id + blog_id selecionado.
- Bloquear Hero de outro usuário ou de outro Blogger mesmo que o cliente envie um assetId válido.
- Guardar assetId e metadados essenciais no snapshot/versionamento do rascunho.
- A prévia deve usar a URL HTTPS persistida. A URL temporária local serve somente para pré-visualização antes do upload e nunca deve ser salva.

## 2. Interface Hero
- Abaixo do seletor, deixar explícito que PNG, WebP e JPG/JPEG são aceitos e que o sistema gera automaticamente o link HTTPS permanente após upload validado; o usuário não precisa colar URL.
- Exibir o link permanente gerado depois da confirmação do servidor, com ação para copiar e prévia usando exatamente esse link.
- Seletor nativo de arquivo compatível com Android/tablet e desktop; aceitar câmera/galeria/arquivos quando o navegador oferecer.
- Mostrar em cada caixa nome, prévia, progresso, erro real, ALT editável, dimensões e link permanente após confirmação do servidor.
- Manter duas caixas distintas: **Imagem Hero** e **Imagem do meio do conteúdo**; cada uma com ações independentes de carregar, substituir, remover e copiar link.
- Permitir substituir/remover antes de salvar o rascunho.
- Desabilitar seleção quando status indisponível ou quota atingida.
- Não limpar o restante do formulário se o upload falhar.

## 3. Carrossel: contrato de escopo
- A busca recebe obrigatoriamente blogId e contentType; servidor confirma propriedade do blog pelo usuário autenticado.
- Buscar apenas documentos publicados do mesmo par user_id + blog_id, nunca consultar catálogo dos outros blogs da conta para essa operação.
- Candidatos devem ter URL HTTPS publicada e imagem HTTPS válida; descartar URL ausente, imagem ausente, URL do próprio conteúdo, duplicados e conteúdo não publicado.
- Classificar relevância complementar e risco de intenção concorrente; não ocultar decisões. Explicar por que cada card foi sugerido.
- A interface permite revisar, remover, reordenar e substituir. A seleção manual prevalece sobre a sugestão automática.
- Ao persistir o rascunho, revalidar cada candidato no servidor contra o mesmo user_id + blog_id. Não confiar em título, URL, imagem ou blogId enviados pelo browser.
- Se não houver candidatos suficientes, mostrar estado vazio e usar fallback estático acessível; nunca preencher com outro Blogger.

## 4. Testes obrigatórios antes de habilitar
- Upload sem configuração R2: indisponível, sem PUT e sem falso sucesso.
- Sessão ausente, CSRF ausente/inválido, blog inexistente e blog pertencente a outro usuário.
- Arquivo acima do limite, arquivo vazio, MIME forjado, SVG, arquivo truncado, imagem malformada e dimensões/pixels excessivos.
- Quota por usuário e quota global; concorrência no último espaço disponível.
- Erro R2, timeout, erro de banco após PUT, reconciliação de objeto órfão.
- Tentativa de salvar Hero de outro usuário ou de outro Blogger.
- Tentativa de injetar URLs externas, URL não HTTPS, `blob:`, `data:` ou chave de objeto fornecida pelo cliente.
- Carrossel com blog A selecionado: nenhum candidato de blog B pode aparecer, mesmo que ambos pertençam ao mesmo usuário.
- Candidato apagado/despublicado entre busca e salvamento; servidor deve rejeitar e pedir atualização.
- Duplicados, auto-link, imagem inválida, URL insegura e zero candidatos.
- Teste de uso no tablet Android e de regressão da prévia mobile/tablet/desktop.

## 5. Dependências e pontos de integração já identificados
- Aplicação Express inicia em `src/index.js`; parser JSON global atual é de 1 MiB.
- Router autenticado e CSRF ficam em `src/routes.js`; handlers editoriais usam `currentUser` e `requireCsrf`.
- `multer` já está presente nas dependências, mas não existe rota Hero integrada nesta branch.
- O adaptador opcional R2 está em `src/editorial-media-storage.js`; ele assina e envia objetos, mas não valida/decodifica imagem e não é chamado por uma rota.
- Rascunhos usam `editorial_drafts` e snapshots em `editorial_draft_versions`; a associação Hero ainda não existe no schema atual desta branch.
- A migração 022 de isolamento SaaS está em uma branch/PR separada e não deve ser presumida como aplicada ou presente nesta base. A migração de mídia deve ser criada sobre a base correta somente depois de reconciliar a cadeia de PRs; não aplicar em produção.
- O endpoint de pacote Claude já limita a análise ao blog selecionado com user_id + blog_id e consulta posts/pages desse mesmo blog. Preservar esse limite no carrossel.

## 6. Critério de conclusão
A funcionalidade só pode ser marcada como concluída depois de existir rota real, persistência, UI conectada, validação completa, testes automatizados e teste manual no tablet. Até lá, a interface deve mostrar explicitamente que upload/carrossel ainda não estão disponíveis.

## Regra de posicionamento de CSS e JavaScript (obrigatória)

- O padrão de montagem/exportação mantém o HTML do conteúdo primeiro e os recursos técnicos globais no final: CSS global no final do pacote HTML e JavaScript global depois do CSS, também no final. Nunca inserir CSS ou JavaScript no início por padrão.
- A interface oferece uma caixa opcional de CSS específico do artigo/página, separado do CSS global compartilhado. Esse CSS adicional não é enviado ao Claude. O CSS global da biblioteca permanece instalado uma única vez no tema Blogger e não é duplicado em cada postagem.
- A preferência de posição do CSS específico oferece `Início do HTML`, `Embaixo do Hero` e `Final do HTML`. O padrão e fallback são `Final do HTML`.
- A preferência é persistida no rascunho e no snapshot de versão, validada no servidor e aplicada no HTML exportado. Rascunhos antigos sem preferência usam `Final do HTML`.
- `Embaixo do Hero` exige um elemento Hero explicitamente marcado no HTML. Sem Hero confirmado, a exportação falha com uma mensagem clara; não desloca o CSS silenciosamente para outro lugar.
- O JavaScript continua na biblioteca global compartilhada, depois do CSS global, e não possui seletor de posição por artigo.
- JavaScript permanece no final do HTML, após o CSS, por padrão e não recebe seletor de posição nesta etapa. Scripts globais devem manter carregamento deferido/idempotente e não podem ser movidos para antes da marcação que utilizam.
- A opção `Embaixo do Hero` só é aplicável quando o slot Hero existe e está identificado na arquitetura. Se não houver Hero, desabilitar essa opção e explicar o motivo; nunca deslocar o CSS silenciosamente para outro local.
- A opção `Início do HTML` só pode ser aplicada ao ponto de inserção definido pelo renderizador, sem quebrar a ordem do documento nem duplicar estilos. A montagem deve manter uma única inclusão da biblioteca global.
- A posição escolhida não altera a arquitetura capturada, não copia CSS/JS bruto do HTML modelo e não permite código inline arbitrário vindo do Claude. A prévia continua sem executar JavaScript.
- Testes obrigatórios: padrão final; seleção das três posições; ausência de Hero; persistência após recarregar/editar rascunho; exportação consistente; CSS/JS sem duplicação; JavaScript sempre no final; regressão de responsividade e prévia segura.
