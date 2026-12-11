# Estado de implementação — fluxo editorial

Este documento separa funcionalidades existentes de requisitos ainda pendentes. A presença de um requisito na especificação não significa que esteja implementado.

## Implementado na branch de desenvolvimento

- Prompt ChatGPT gerado pelo sistema com data, idioma, categoria, tipo de conteúdo, mercado e assunto.
- Seleção obrigatória de um único Blogger; o backend limita a consulta do catálogo ao usuário e ao blog selecionado.
- Monitoramento do feed e verificação inicial aplicados ao Blogger selecionado.
- Resposta ChatGPT colada manualmente e incorporada ao briefing Claude como contexto externo não confiável.
- Prompt Claude gerado pelo sistema; execução e retorno de Claude permanecem manuais.
- Biblioteca de arquitetura HTML versionada por escopo (both/article/page), com prioridade do tipo específico e histórico.
- Extração estrutural offline com árvore semântica, classes permitidas, plano de layout, contagens e indicadores de requisitos; HTML, texto, URLs, scripts e CSS/JS originais não são persistidos.
- Biblioteca global CSS/JavaScript versionada por conta; validação de código e bloqueio de execução de JavaScript na prévia.
- Renderizador com reconstrução limitada de wrappers e distribuição de blocos em slots reconhecidos.
- Prévia isolada com larguras de referência mobile/tablet/desktop.
- Rascunhos privados com histórico, arquitetura e biblioteca global fixadas; exportação manual separada de HTML, CSS e JavaScript.
- Botão flutuante + no shell, com ações Nova postagem/Nova página, suporte de teclado/Escape, ARIA, reduced-motion, espaço para rolagem e preservação validada do blogId selecionado.
- Caixa de resposta ChatGPT posicionada imediatamente abaixo do prompt de pesquisa.

## Atualização — sessão de pesquisa ChatGPT

- Adicionada migração 023 para armazenar prompt, escolhas, resposta colada do ChatGPT e briefing Claude por usuário e Blogger.
- Adicionadas rotas autenticadas para criar sessões, listar as 30 mais recentes do Blogger selecionado e atualizar a resposta/briefing; consultas e alterações usam user_id e blog_id/ID da sessão.
- A tela salva o prompt assim que ele é gerado, mostra histórico resumido do Blogger selecionado e salva a resposta ChatGPT junto ao briefing Claude quando o usuário aciona a atualização.
- Adicionado link para abrir ChatGPT em nova aba. O link não transfere catálogo nem contexto automaticamente; a cópia/colagem e o uso do MCP continuam manuais.
- A migração 023 ainda precisa ser aplicada no ambiente de desenvolvimento/teste antes de usar essas rotas. Não foi aplicada em produção.
- A restauração de uma sessão antiga diretamente nas caixas ainda não está implementada; o histórico atual é uma lista de registros e estados.

## Atualização — recuperação de pesquisas salvas

- Cada item do histórico agora oferece a ação “Reabrir esta pesquisa”.
- A recuperação busca prompt ChatGPT, resposta colada, briefing Claude, tópico, tipo de conteúdo e escolhas de pesquisa salvas.
- O endpoint de detalhe exige autenticação e consulta por ID da sessão + user_id + blog_id; a interface também confere se o registro pertence ao Blogger atualmente selecionado.
- A recuperação restaura os campos sem gerar nova pesquisa nem chamar APIs externas.
- O briefing restaurado fica disponível para copiar; se a resposta ChatGPT for alterada, a proteção de briefing desatualizado volta a bloquear a cópia conjunta até atualizar o pacote Claude.
- Os testes estáticos foram atualizados, mas ainda não foram executados em CI. A migração 023 continua pendente de aplicação em ambiente de desenvolvimento/teste; não aplicar em produção.

## Parcial — precisa de aprofundamento antes do aceite

- Extração de arquitetura: já gera árvore e layout_plan, mas ainda não captura fielmente todos os breakpoints, slots, proporções e regras de mídia; dependências desconhecidas e acessibilidade exigem inventário mais completo.
- Montagem: suporta wrappers e componentes conhecidos, mas não reproduz arbitrariamente qualquer layout; slots sem correspondência precisam ser identificados sem distribuição aproximada.
- Componentes: há renderização declarativa de carrossel/quiz/abas/chips/disclosure/calculadora; isso não significa que o carrossel já seja alimentado pelo catálogo Blogger.
- Prévia: o iframe é isolado e não executa JS; os botões de viewport são larguras de referência, não substituem teste físico no tablet.

## Pendente — não afirmar como concluído

- Upload real da imagem Hero pelo tablet/computador. A arquitetura R2 Standard no Free está documentada e existe um adaptador opcional com validação de configuração, assinatura SigV4 e testes; ainda não há rota de upload, integração com a interface, bucket/domínio configurados nem armazenamento ativado.
- Armazenamento persistente, URL HTTPS estável, validação de formato/conteúdo/dimensões, limites por conta e associação segura ao slot Hero.
- Inserção e revisão de ALT, dimensões e regras responsivas da Hero na prévia e no rascunho.
- Busca de candidatos do carrossel exclusivamente no catálogo do Blogger selecionado.
- Validação de imagem e URL publicada dos candidatos, prevenção de duplicados/auto-link e exclusão de itens de intenção concorrente quando prejudicial.
- Interface para revisar, remover, reordenar e substituir cards do carrossel.
- Fallback estático acessível quando o componente interativo não estiver aprovado.
- Teste ponta a ponta no tablet real e testes adicionais de isolamento multi-tenant, upload malicioso, URLs e seleção de carrossel.

## Ordem de execução

1. Concluir CI do head atual e revisar o shell no tablet.
2. Definir e implementar armazenamento persistente gratuito para Hero; não usar disco efêmero do Render e não simular sucesso quando a configuração não existir.
3. Implementar upload, validação, endpoint de leitura estável e associação da Hero ao conteúdo.
4. Implementar endpoint de candidatos do carrossel com filtro obrigatório por user_id + blog_id e revisão manual na interface.
5. Integrar Hero e carrossel ao contrato Claude, renderizador, prévia e snapshots de rascunho.
6. Aprofundar extração/slots e adicionar testes de aceitação ponta a ponta.
7. Só considerar PR pronta após todos os checks verdes e revisão visual/funcional.

## Proteções operacionais

- Trabalho somente na branch feat/chatgpt-editorial-template-architecture enquanto a PR estiver em revisão.
- Não mesclar, não aplicar migrations na produção, não fazer deploy de produção e não publicar no Blogger sem checkpoint separado.
- Claude continua sendo executado manualmente pelo usuário.
- Priorizar serviços e limites gratuitos; não habilitar recursos pagos sem autorização explícita.
