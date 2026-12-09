# Arquitetura da biblioteca global de ativos editoriais

## Objetivo e decisão arquitetural

Os nove blogs devem compartilhar **uma única biblioteca editorial global versionada**. Não gerar nem copiar um novo CSS ou JavaScript para cada artigo ou página. O HTML e os dados de cada conteúdo continuam individuais; os motores de componentes e os estilos-base são compartilhados.

A biblioteca global é independente dos temas Blogger. Ela só pode estilizar elementos dentro de uma raiz própria, por exemplo `[data-editorial-root]`, e nunca deve redefinir `body`, cabeçalhos do tema, widgets, links globais, fontes globais ou classes de terceiros.

## Separação de responsabilidades

- **GPT-6 / Blogger SEO Intelligence:** pesquisa, catálogo, diferenciação editorial, validação, montagem, metadados, compatibilidade e versionamento.
- **Claude — uma única etapa de engenharia:** criar ou atualizar a biblioteca global CSS/JS a partir desta especificação. Essa tarefa é distinta da redação.
- **Claude — redação de cada conteúdo:** entregar somente texto editorial estruturado, marcação semântica e dados declarativos dos componentes solicitados. Não gerar CSS, JavaScript, scripts ou código de infraestrutura.
- **Blogger SEO Intelligence:** sanitizar, validar, compor a prévia, associar versão da biblioteca e guardar rascunho privado. Publicação continua separada e exige aprovação explícita.

## Camadas

1. **Biblioteca global CSS:** estilos de componentes reutilizáveis, escopados à raiz editorial.
2. **Biblioteca global JavaScript:** inicialização idempotente, delegação de eventos, sem dependências externas e sem executar código fornecido pelo conteúdo.
3. **Dados por instância:** JSON declarativo e marcação semântica de cada carrossel, quiz, aba, chip ou calculadora.
4. **Conteúdo individual:** título, texto, fontes, imagens, respostas, perguntas, valores e links.
5. **Configuração por blog:** tokens visuais permitidos (ex.: cor de destaque, raio, largura), sem duplicar a biblioteca e sem permitir CSS arbitrário.
6. **Metadados de página:** preload e metadados SEO são produzidos pelo montador de página, não inseridos no corpo do artigo.

## Componentes compartilhados

| Componente | Código global | Dados por artigo/página |
|---|---|---|
| Carrossel | Navegação, teclado, botões, acessibilidade e responsividade | Cards, títulos, imagens, links e textos |
| Quiz | Estado, seleção, pontuação, feedback e acessibilidade | Perguntas, alternativas, respostas e explicações |
| Abas | Alternância, teclado e ARIA | Rótulos e painéis |
| Chips | Seleção e estado | Opções e significado |
| Calculadora | Controles, validação e formatação comum | Fórmula/parâmetros e rótulos; cálculos especializados exigem módulo aprovado |
| Expandir/recolher | Alternância acessível | Conteúdo e rótulos |
| Imagens responsivas | Validação e geração de atributos/metadados | URL, variantes, dimensões, alt e legenda |
| JSON-LD | Templates e validação estrutural | Dados reais específicos da página |

Nenhum componente deve depender de IDs globais repetidos. Cada instância deve ter identificador único ou escopo local e suportar várias instâncias na mesma página.

## Editorial Media Engine — imagens

O sistema deve aceitar um objeto de imagem estruturado, nunca um bloco arbitrário de HTML. Campos previstos:

- `src`: URL HTTPS final e válida.
- `srcset`: lista de variantes HTTPS, cada uma com largura positiva em descritores `w`.
- `sizes`: valor responsivo validado/normalizado; usar padrão configurável quando ausente.
- `alt`: texto alternativo específico, obrigatório para imagem informativa; imagem decorativa deve ser explicitamente marcada.
- `width` e `height`: dimensões intrínsecas positivas e coerentes.
- `caption` e `title`: opcionais, conteúdo textual escapado.
- `role`: hero, conteúdo, card ou decorativa.

Regras:
- Somente HTTPS; rejeitar URLs com usuário/senha, esquemas não HTTP(S), atributos de evento e fontes não confiáveis.
- A imagem hero, quando realmente for a maior imagem LCP e estiver visível no início, pode receber `fetchpriority="high"` e `loading="eager"`.
- Imagens fora da primeira área visível devem usar `loading="lazy"` e não receber prioridade alta.
- `decoding="async"` é padrão para imagens comuns; exceções precisam de justificativa.
- O `<link rel="preload" as="image">` deve existir no HEAD somente quando o montador puder garantir que corresponde exatamente ao recurso escolhido pelo navegador. Se usar `imagesrcset`/`imagesizes`, os candidatos e tamanhos precisam corresponder aos atributos da imagem para evitar download duplicado.
- Não inserir preload em cada artigo manualmente nem gerar preload para todas as imagens.
- Nunca inventar URL de variantes. Se não houver variantes verificadas, usar somente `src`.
- Preservar `width`/`height` para reservar espaço e reduzir CLS.
- A prévia da aplicação continua isolada. Não abrir acesso irrestrito à rede ou à sessão para mostrar imagens remotas; implementar proxy/allowlist de imagem separadamente se a prévia precisar delas.

## Segurança e compatibilidade

- CSS global sem seletores que escapem da raiz editorial; sem `@import`, fontes externas, overlays de tela inteira ou regras de tema.
- JS sem `eval`, `Function`, scripts inline, inserção de HTML não confiável, coleta de dados, cookies, localStorage de sessão ou chamadas de rede.
- Inicialização idempotente: não duplicar listeners nem inicializar novamente instâncias já prontas.
- Usar delegação de eventos e APIs DOM seguras (`textContent`, atributos validados).
- Suportar CSP restritiva, mobile e desktop, teclado e leitores de tela.
- Falha fechada: componente inválido permanece como conteúdo estático legível; não quebra o artigo.
- Versionar CSS e JS juntos como uma release imutável, com hash, data, compatibilidade e changelog.
- Cada rascunho registra a versão da biblioteca usada na prévia. Uma atualização futura da biblioteca não altera silenciosamente rascunhos ou páginas já publicadas.
- Configuração por blog só pode sobrescrever tokens documentados; não pode fornecer CSS/JS livre.

## Estado atual que não deve ser confundido com a arquitetura final

A migração 018 criou `custom_css` e `custom_js` em cada rascunho e snapshots históricos. Esses campos são ativos técnicos legados/per-rascunho, não uma biblioteca global compartilhada. Não os apagar nem migrar automaticamente sem plano de compatibilidade, inventário e backup. A nova arquitetura deve introduzir uma biblioteca central separada e decidir explicitamente como tratar esses campos antigos.

O contrato atual de Claude proíbe CSS/JS e o sanitizador atual não aceita imagens. Não assumir que imagens, preload, componentes ou biblioteca global já estejam implementados. A aceitação deve ser incremental, com testes e sem afetar conteúdo publicado.

## Plano de implementação em 10 rodadas

1. Inventariar pontos de entrada, preview, persistência, histórico e contrato atual; documentar gaps.
2. Definir modelo/versionamento da biblioteca global e vínculo do rascunho à versão, sem apagar campos antigos.
3. Criar armazenamento/serviço autenticado para releases globais e configuração visual por blog.
4. Criar pipeline de validação CSS/JS: limites, escopo, proibições e hash; sem execução na prévia.
5. Implementar contrato seguro de imagens e variantes responsivas.
6. Implementar metadados de HEAD/preload com correspondência exata ao recurso hero.
7. Implementar motores globais de carrossel e quiz com dados declarativos por instância.
8. Implementar abas, chips, expandir/recolher e contrato de calculadoras; fórmulas especializadas permanecem dados/módulos revisados.
9. Integrar a prévia isolada e o montador de HTML sem executar scripts de conteúdo; mostrar versão da biblioteca.
10. Testes de regressão, documentação do prompt único do Claude, CI, revisão do diff e PR. Nenhuma publicação Blogger nem alteração de tema nesta etapa.

## Critérios de aceite

- Um CSS global e um JS global compartilhados pelos nove blogs.
- Nenhum artigo novo exige colar CSS/JS próprio para componentes padrão.
- Claude não é chamado automaticamente; usuário continua copiando e colando manualmente.
- HTML e dados são específicos por conteúdo; motores são globais.
- Preload de hero não duplica downloads e não prioriza imagens abaixo da dobra.
- Conteúdo inválido degrada para HTML estático legível.
- Biblioteca é versionada e não altera retroativamente rascunhos/publicações.
- Sem publicação automática, chamadas de escrita ao Blogger ou alteração de tema.
