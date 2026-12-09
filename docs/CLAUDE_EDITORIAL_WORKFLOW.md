# Fluxo editorial com Claude — artigos e páginas

## Objetivo

Separar pesquisa/decisão editorial, redação assistida pelo Claude e montagem técnica no Blogger SEO Intelligence. O Claude redige; a aplicação controla o catálogo, valida o retorno e monta a publicação. O tema do Blogger nunca é enviado ao Claude como material de edição.

## Fluxo operacional

1. **Escolher o assunto e o tipo de conteúdo**: artigo ou página. Registrar país/mercado, público, idioma, intenção de busca e objetivo.
2. **Atualizar e consultar os nove blogs**: usar o catálogo sincronizado antes de pesquisar. Se algum blog falhar na sincronização ou o catálogo estiver desatualizado, interromper a decisão editorial.
3. **Analisar cobertura existente**: localizar artigos e páginas semelhantes, identificar blog responsável, intenção de busca, ângulo, lacunas e risco de canibalização.
4. **Pesquisar fontes externas**: para finanças/notícias, pesquisar somente depois da etapa 2 e 3. Priorizar fontes primárias (órgãos reguladores, bancos centrais, documentos oficiais, empresas e pesquisas originais); registrar URL, título, instituição e data. Separar fatos confirmados de estimativas/opiniões.
5. **Escolher o destino**: recomendar um dos nove blogs e explicar por que ele é o melhor destino. Se a oportunidade for atualizar conteúdo existente, não propor nova URL sem justificar a diferenciação.
6. **Gerar pacote para Claude**: entregar briefing, fatos, fontes, diferenciação, estrutura, entidades/termos relevantes, links internos candidatos e restrições. Não enviar credenciais, tokens, dados privados, CSS, JavaScript, tema completo ou código de infraestrutura.
7. **Redação no Claude**: o usuário copia apenas o pacote editorial para uma conversa com Claude. Claude devolve conteúdo editorial estruturado, sem código de tema, CSS, JavaScript, scripts, iframes ou publicação.
8. **Receber retorno na aplicação**: o usuário cola o JSON completo na área de criação. A aplicação valida o contrato, limita tamanhos e bloqueia tags e atributos perigosos.
9. **Montar e revisar**: a aplicação monta uma prévia isolada com HTML sanitizado, CSP restritiva e iframe sandbox. A prévia permite largura mobile e desktop; CSS/JS do tema permanecem separados.
10. **Guardar**: somente após clicar em “Salvar rascunho privado”, o conteúdo é armazenado em `editorial_drafts` no banco da aplicação, associado ao blog escolhido. A biblioteca permite listar e reabrir rascunhos. Nenhuma chamada ao Blogger é feita nessa etapa.
11. **Aprovar publicação**: integração futura deve criar um rascunho no Blogger ou publicar somente após confirmação explícita em uma etapa separada. Nunca publicar automaticamente.

## O que copiar e onde

- **Para Claude:** somente o pacote/briefing editorial gerado para aquele assunto. Não copiar o tema, CSS, JavaScript, tokens, credenciais nem arquivos internos.
- **De Claude:** a resposta estruturada completa, sem adicionar código externo.
- **Onde colocar a resposta:** na área “Receber a resposta do Claude” da página de criação editorial. Valide o JSON, revise a prévia e salve como rascunho privado. CSS e JavaScript complementares, quando necessários, são inseridos nos campos técnicos separados; não são enviados ao Claude nem executados na prévia.

## Contrato editorial esperado

A resposta deve conter:
- `content_type`: `article` ou `page`
- `title`
- `meta_description`
- `slug_suggestion` (sugestão, nunca alteração automática de URL)
- `excerpt`
- `sections`: lista ordenada de blocos com `id`, `heading` e `body_html`
- `faq`: lista de perguntas e respostas, quando fizer sentido
- `conclusion`
- `sources`: fontes usadas com título, instituição, URL e data
- `internal_link_suggestions`: URLs do catálogo, com texto-âncora e motivo
- `editorial_notes`: limitações, fatos a confirmar e pontos que exigem revisão

O corpo pode usar HTML semântico limitado (parágrafos, headings, listas, tabelas simples, citações e links). Não pode conter `html`, `head`, `body`, `style`, `script`, `iframe`, handlers `on*`, formulários ou CSS inline. A aplicação valida o contrato, reconstrói o HTML com allow-list e descarta atributos fornecidos pelo modelo, exceto links HTTPS ou relativos seguros.

## Regras para artigos e páginas

### Artigos
- Resolver uma intenção de busca específica.
- Trazer informação útil e atualizada, não apenas reescrever uma notícia.
- Explicar impactos práticos, condições, riscos, limitações e próximos passos quando aplicável.
- Não inventar números, taxas, datas, citações, fontes ou declarações.
- Distinguir informação geral de aconselhamento financeiro individual.
- Indicar data de atualização quando o assunto for sensível ao tempo.

### Páginas
- Ter finalidade institucional/permanente clara.
- Não usar estrutura de notícia nem competir com artigos.
- Conteúdo legal (privacidade, termos, avisos) exige revisão apropriada e dados reais do site; não inventar entidade legal, endereço ou política de tratamento de dados.

## Separação de responsabilidades

- **Pesquisa/seleção:** GPT-6 e ferramentas de pesquisa, com consulta prévia ao catálogo.
- **Redação:** Claude, usando somente o pacote editorial.
- **Montagem/validação:** Blogger SEO Intelligence.
- **Tema:** HTML, CSS, JavaScript e componentes ficam em áreas técnicas separadas; o Claude não os edita.
- **Publicação:** Blogger SEO Intelligence, somente após prévia e aprovação do usuário.

## Estado atual conhecido

O repositório possui interface manual de briefing e retorno do Claude, validação de JSON, prévia segura, biblioteca de rascunhos privados e persistência versionada de HTML/CSS/JavaScript. A geração de briefing agora exige exatamente nove blogs conectados e sincronizados nos últimos sete dias; se o catálogo estiver incompleto ou desatualizado, a pauta é bloqueada até a sincronização. A ponte MCP não conecta automaticamente o ChatGPT ao serviço; sua configuração e teste continuam sendo etapas separadas.


---

# Fluxo editorial com Claude — artigos, páginas e biblioteca global

## Regra principal

O CSS global e o JavaScript global são uma biblioteca compartilhada, gerada ou atualizada em uma tarefa de engenharia separada e versionada. Eles não são gerados novamente para cada artigo ou página. Os campos `custom_css` e `custom_js` da migração 018 são legado por rascunho e não devem ser tratados como a biblioteca global.

## Duas tarefas manuais distintas com Claude

1. **Engenharia da biblioteca (ocasional):** copiar uma única vez o prompt `prompts/claude-global-editorial-library.md` e a especificação `docs/EDITORIAL_GLOBAL_ASSET_ARCHITECTURE.md` para Claude. A resposta deve ser revisada, testada e integrada ao repositório por uma alteração versionada. Não colar o código global em artigos.
2. **Redação (cada artigo/página):** copiar somente o briefing gerado pelo Blogger SEO Intelligence. Claude devolve JSON editorial com texto, estrutura semântica, dados declarativos dos componentes e metadados de imagem quando solicitados. Não devolve CSS, JavaScript, scripts ou infraestrutura.

## Imagens e componentes

A aplicação é responsável por validar dados de imagem, gerar HTML responsivo e metadados de HEAD. O Claude pode sugerir metadados e texto alternativo, mas não deve escrever tags `<link rel=preload>`, escolher variantes não fornecidas ou inventar URLs. Motores de carrossel/quiz/abas/chips/calculadoras são globais; cards, perguntas, alternativas, valores, rótulos, imagens e textos são dados individuais.

## Segurança e publicação

A biblioteca é armazenada separadamente, validada e versionada. A prévia não executa JS editorial nem código livre. Atualizar a biblioteca não modifica retroativamente rascunhos ou conteúdo publicado. Salvar rascunho não chama Blogger. Publicar ou alterar conteúdo Blogger continua exigindo fluxo separado com prévia e confirmação explícita.
