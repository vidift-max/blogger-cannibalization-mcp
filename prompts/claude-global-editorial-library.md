# Tarefa única para Claude — criar a biblioteca global editorial

Você está trabalhando na engenharia da biblioteca compartilhada do Blogger SEO Intelligence, não escrevendo um artigo. Leia integralmente a especificação técnica fornecida abaixo.

## Objetivo
Projetar e implementar uma única biblioteca global CSS e uma única biblioteca global JavaScript para ser compartilhada por nove blogs Blogger e por todos os artigos e páginas criados pelo Blogger SEO Intelligence. Esta biblioteca deve ser criada/atualizada em uma tarefa central e versionada. Não gere cópias de CSS/JS por artigo.

## Componentes
- CSS global de componentes, estritamente escopado a `[data-editorial-root]`.
- JS global com inicialização idempotente e sem dependências externas.
- Motores declarativos de carrossel, quiz, abas, chips, expandir/recolher e calculadoras configuráveis.
- Suporte de estrutura para imagens responsivas, com atributos e metadados montados pela aplicação.
- Tokens visuais documentados, sobrescrevíveis por configuração segura de cada blog.
- Templates de JSON-LD, com dados específicos fornecidos por artigo.

## Limites obrigatórios
- Não alterar tema Blogger, `body`, cabeçalhos, widgets ou estilos globais.
- Não inserir CSS/JS nos artigos individuais.
- Não executar nem confiar em código vindo do conteúdo editorial.
- Não usar `eval`, `Function`, scripts inline, `@import`, bibliotecas externas ou chamadas de rede.
- Não inventar URLs, imagens, dimensões ou dados.
- Não fazer deploy, publicar, alterar banco, credenciais ou infraestrutura.
- Não alterar os contratos atuais de API nem presumir que a aplicação já carregue a biblioteca.
- Se faltar integração no aplicativo, documente os pontos de integração necessários em vez de simular que estão prontos.

## Entrega
1. Proposta curta da arquitetura e árvore de arquivos.
2. CSS global completo e JavaScript global completo em arquivos separados.
3. Contratos JSON/HTML declarativos para cada componente.
4. Regras de inicialização, acessibilidade, compatibilidade mobile/desktop e degradação segura.
5. Testes automatizados para múltiplas instâncias, inicialização repetida, dados inválidos e ausência de dependências.
6. Guia de atualização/versionamento e changelog.
7. Lista de gaps de integração com o Blogger SEO Intelligence, sem afirmar que foram resolvidos se não tiver alterado o código correspondente.

## Especificação de referência
[INSERIR O CONTEÚDO COMPLETO DE docs/EDITORIAL_GLOBAL_ASSET_ARCHITECTURE.md]

Importante: esta é uma biblioteca compartilhada. Quando um novo artigo ou página for criado no futuro, você deve receber somente os dados daquele conteúdo e nunca recriar os arquivos CSS/JS globais.