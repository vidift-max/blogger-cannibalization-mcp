# Auditoria de continuidade — Blogger SEO Inteligência
Data da conferência: 2027-01-01
Branch auditada: `integration/layout-camera-foundation`
PR de integração: #275 (base #274)
Escopo: estado do código e das decisões; não autoriza merge, deploy, migração no banco principal ou escrita no Blogger.

## 1. Decisões confirmadas que devem permanecer

- O painel nativo do Blogger é usado para consulta/conferência do estado real e recursos nativos. A Blogger SEO Inteligência concentra análise, edição, correção, organização e preparação de conteúdo.
- A plataforma é a fonte da verdade para identidade, permissões, estado, histórico e auditoria. Regra resumida: a IA analisa/recomenda; a plataforma valida e executa fluxos autorizados.
- Nenhuma publicação, edição, exclusão, mudança de tema/configuração ou correção no Blogger acontece sem aprovação explícita do proprietário. Exibir: “As alterações só seguem para o Blogger após sua aprovação.”
- Um MCP principal compartilhado, com OAuth, escopos e ferramentas por domínio; não três MCPs independentes.
- Os três agentes especializados definidos na arquitetura são:
  1. Agente da Plataforma — inteligência transversal de SEO, qualidade editorial, indexação, desempenho e monetização.
  2. Agente do Aplicativo de Captura — coleta e interpreta evidências visuais/estruturais autorizadas do Layout e, posteriormente, Configurações.
  3. Agente de Criação de Artigos — pesquisa, compara com catálogo, evita canibalização e prepara rascunhos versionados.
- ChatGPT e Claude são clientes/modelos que podem usar o MCP autorizado. O MCP não é um agente e não concede acesso a conversas privadas de outros usuários.
- Claude permanece como etapa manual no fluxo atual; a plataforma gera o pacote, recebe o retorno e valida/monta o rascunho.
- Fontes externas, conteúdo de usuários e respostas de modelos são dados não confiáveis; evidências, hipóteses e recomendações precisam permanecer separadas.
- Aprendizado entre blogs exige consentimento separado, anonimização, revisão e coorte mínima de cinco blogs distintos.
- Escopo editorial prioritário da conta: Smart Travel Finance e STATESIDE MONEY / STATESIDE DINHEIRO. Não ampliar para blogs excluídos sem nova decisão explícita.
- Priorizar opções gratuitas; não habilitar serviços pagos nem upgrades sem decisão específica.

## 2. Estado confirmado no código da candidata

### MCP/OAuth e isolamento
- O servidor OAuth MCP está implementado em `src/editorial-mcp-oauth-server.js`, com grants vinculados ao usuário e ao único Blogger autorizado no consentimento.
- Os escopos incluem leitura do catálogo, inteligência, AdSense, desempenho, pesquisa externa e controle limitado da sessão de captura.
- O servidor instrui os clientes a não enviar `blog_id` e a não publicar/editar/excluir conteúdo.
- O endpoint legado de token global não deve ser reativado para o SaaS multiusuário.
- Existem testes de OAuth, isolamento multi-tenant, ferramentas MCP de desempenho, inspeção Layout e controle pause/resume/stop.

### Inteligência editorial e criação
- `src/editorial-intelligence.js` entrega conhecimento aprovado nos modos `standard` e `advanced`.
- `standard`: planejamento, SEO, canibalização e verificações básicas; não acrescenta scripts especiais.
- `advanced`: permite avaliar recursos interativos/JavaScript somente com inventário completo do catálogo, tema e scripts existentes.
- `src/chatgpt-editorial.js` prepara pesquisa e briefing para o ChatGPT; `src/claude-editorial.js` prepara o pacote para Claude e valida a resposta estruturada.
- A resposta ChatGPT colada manualmente é marcada como contexto externo não verificado e deve ser conferida.
- Rascunhos e arquitetura HTML versionada existem; a extração/montagem ainda não reproduz arbitrariamente todos os layouts, breakpoints e slots.
- A documentação de criação registra pendências de mídia: upload persistente real, validação de bytes, R2/domínio, associação segura dos assets aos drafts, interface Hero/inline e revisão visual/ponta a ponta.

### AdSense e monetização
- `src/adsense-observatory.js` diferencia estado do site, detecção estática de código, solicitações, impressões e ganhos; não infere aprovação ou anúncios exibidos a partir de um único sinal.
- A integração AdSense usa escopo somente leitura `adsense.readonly` e consentimento privado separado do Blogger OAuth.
- A observação coletiva exige consentimento adicional, anonimização, revisão e coorte mínima de cinco blogs.
- `src/external-ai-monetization-research.js`, migração 049 e ferramentas MCP registram perguntas e casos públicos/voluntários, com status inicial `pending_review`; somente achados aprovados são entregues à inteligência.
- A pesquisa externa não acessa conversas privadas de ChatGPT/Claude de terceiros.
- Não existe ainda crawler/coletor web próprio nem chamada server-to-server automática a APIs OpenAI/Anthropic. ChatGPT/Claude fazem a pesquisa pública na conversa/cliente quando disponível e enviam o resultado estruturado ao MCP.
- A existência das ferramentas não prova que já haja uma base populada de casos externos aprovados.

### Desempenho e captura
- O MCP já registra `get_selected_blog_search_performance`, protegido por `editorial:performance:read`, que tenta ler Search Console e GA4 do Blogger autorizado e diferencia cliques de pesquisa de visualizações GA4.
- O MCP já registra status da inspeção Layout e controles pause/resume/stop da sessão companion, com escopo separado `editorial:layout:control`. Esses comandos controlam somente a sessão companion, não o Blogger.
- A observação DOM sanitizada do companion é limitada ao caminho Layout, com blog ID redigido; não deve ser confundida com captura de Configurações.
- O companion Tauri desktop tem base executável e checks de build/teste. A captura nativa Android MediaProjection não está implementada; não há APK de lançamento verificado nem teste real concluído no Galaxy A10.
- A captura visual ainda não é um agente autônomo de ponta a ponta: a interpretação semântica, executor validado e ligação completa entre missões, observações, contexto editorial e UI precisam de aceite real.

## 3. Validação recente observada

- PR #275: aberto, draft, branch `integration/layout-camera-foundation`, head `9b3fe6d26abf83cbeb752d0a046717f5acc07d7c`, base `integration/editorial-release-candidate`.
- PR #274: aberto, draft, base da candidata editorial.
- No commit consultado do PR #275, os seis checks retornaram sucesso: build Cloudflare Worker, builds companion macOS/Windows/Linux, restore-integration e validate.
- Checks verdes validam os jobs executados, não comprovam OAuth real com ChatGPT/Claude, uso real do AdSense, instalação Android, revisão visual em tablet ou funcionamento em produção.
- Render foi conferido em modo leitura: serviço principal continua ligado à branch `feat/editorial-central-nine-blogs`; serviço MCP continua ligado à `v2-saas-alpha`. Nenhum dos dois está executando automaticamente esta candidata integrada.
- Neon principal foi consultado somente em leitura: `schema_migrations` registra a última migração como `037_post_backup_verification_failed.sql`.
- A branch candidata contém migrações 038, 039 e 041–050. Não foi encontrado arquivo 040 na árvore consultada; confirmar se o número foi reservado ou se falta uma migração antes de preparar qualquer sequência.
- Nenhuma migração 038–050 foi aplicada ao banco principal nesta auditoria.

## 4. Pendências priorizadas

### P0 — antes de qualquer liberação integrada
1. Resolver a lacuna/numeração 040 e revisar dependências/ordem das migrações 038–050.
2. Executar restore e testes PostgreSQL em branch de teste isolada, sem aplicar no banco principal.
3. Conferir todos os escopos OAuth solicitados por ChatGPT e Claude, telas de consentimento, callback allowlist, revogação e troca de Blogger; fazer testes reais em cada cliente compatível.
4. Atualizar a descrição do PR #275: ela diz que ferramentas MCP de desempenho/Layout ainda estão pendentes, embora já existam no head consultado; confirmar o estado e documentar o que resta de wiring.
5. Fazer revisão de segurança independente do fluxo OAuth, tenant isolation, conteúdo não confiável e permissões de escrita.
6. Não mesclar nem implantar até revisão dos PRs e checkpoint explícito.

### P1 — fechar os três agentes como fluxos funcionais
1. Agente da Plataforma: finalizar painel administrativo para cadastrar, verificar, aprovar, atualizar e aposentar conhecimento; mostrar proveniência, data, confiança e status.
2. Agente da Plataforma: implementar coleta/revisão operacional de fontes públicas externas; até lá, manter pesquisa assistida por ChatGPT/Claude claramente identificada.
3. Agente de Criação: ligar o pacote de inteligência, brief externo, catálogo, arquitetura, componentes, imagens e rascunho num fluxo ponta a ponta, com histórico e validação.
4. Agente de Captura: fechar API autenticada, upload/armazenamento das evidências, validação semântica, relatórios e ligação com o contexto do blog; manter apenas leitura e recomendações.
5. Criar UI administrativa para a fila de casos externos e observações AdSense; as ferramentas MCP de revisão já existem, mas não equivalem a uma interface administrativa pronta.
6. Testar consentimentos independentes: AdSense privado, compartilhamento coletivo e envio de caso externo.

### P2 — criação, mídia e experiência
1. Implementar upload persistente Hero/inline com validação real de bytes/MIME/dimensões, quotas e ownership.
2. Configurar armazenamento e domínio somente após avaliar disponibilidade/custo; não habilitar R2 pago automaticamente.
3. Implementar seleção de carrossel somente a partir do catálogo do Blogger selecionado, com revisão manual e fallback acessível.
4. Aprofundar extração de breakpoints, proporções, slots e regras responsivas; nunca aproximar slot sem evidência.
5. Completar Android MediaProjection e testar instalação, pausa, retomada com novo consentimento do sistema e captura no aparelho real; manter desktop/tablet.
6. Fazer validação real em celular/tablet e desktop, além da suíte automatizada.

### P3 — operacionalização e produto
1. Confirmar sincronização de feeds/XML, cobertura integral do catálogo e monitoramento dos dois blogs autorizados.
2. Confirmar PageSpeed, Search Console, GA4, indexing e diagnósticos com contas conectadas e permissões reais.
3. Finalizar acesso Google antes de mostrar áreas privadas, navegação persistente e blog selecionado.
4. Confirmar limites por plano, papéis administrativos, quotas e isolamento por tenant.
5. Revisar fluxo de correções em lote: prévia, backup/hash, revalidação de estado, aprovação, escrita e verificação pós-escrita.
6. Validar backup/restauração e relatório de cobertura sem apagar arquivos originais.

## 5. Pesquisa AdSense: critérios que devem orientar a plataforma
- Não existe um número universal de artigos que garanta aprovação.
- Avaliar o site como um todo: originalidade/valor, navegação, experiência, conteúdo suficiente, acessibilidade do crawler, HTTPS, páginas completas e conformidade com políticas.
- Distinguir site em revisão, site pronto, código detectado, solicitação de anúncio, impressão e receita.
- Registrar contagem de artigos/páginas somente com evidência e data; não inferir causalidade.
- Usar fontes oficiais Google para regras; relatos públicos/voluntários permanecem rotulados conforme a força da evidência.
- A inteligência deve orientar revisão, nunca prometer aprovação, tráfego ou ganhos.

## 6. Regras para continuidade
- Continuar em lotes de dez rodadas de desenvolvimento/teste e reportar resultados verificáveis.
- Trabalhar em branches de desenvolvimento/integração, preservando as branches e PRs existentes.
- Não mesclar PR, mudar branch de produção, disparar deploy, alterar variáveis secretas, aplicar migração no banco principal, escrever no Blogger ou ativar serviço pago sem checkpoint específico.
- A autorização geral para continuar não substitui confirmação de uma operação concreta que afete produção, dados persistentes ou custos.
- Cada entrega deve indicar: arquivos alterados, testes executados, resultado, limitações e próximo item.
