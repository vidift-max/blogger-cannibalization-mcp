# Arquitetura dos três agentes e do MCP principal

Status: proposta técnica versionada para revisão. Este documento não autoriza deploy, migração de banco, alteração no Blogger ou publicação.

## Decisão arquitetural

A plataforma terá **três agentes especializados** e **um servidor MCP principal compartilhado**, com ferramentas agrupadas por domínio e protegidas por permissões. Não serão criados três servidores MCP independentes por padrão.

O MCP é a camada padronizada de ferramentas e contexto para clientes de IA autorizados. Não é um agente e não substitui a API interna da aplicação. A aplicação continua sendo a fonte da verdade para identidade, autorização, dados, estado dos trabalhos e auditoria.

## Papéis

### 1. Agente da Plataforma

Responsabilidade: inteligência transversal e conhecimento operacional/editorial da plataforma.

- Reúne sinais autorizados de SEO, qualidade editorial, experiência do leitor, indexação, desempenho e monetização.
- Analisa resultados e evidências; separa fatos, hipóteses e recomendações.
- Quando houver consentimento específico, contribui para aprendizado agregado entre blogs comparáveis, com minimização, anonimização, limiar de coorte e revisão.
- Entrega recomendações contextualizadas ao Agente de Criação e ao fluxo de correções.
- Não publica, altera nem exclui conteúdo por conta própria.

### 2. Agente do Aplicativo de Captura

Responsabilidade: obter evidências visuais e estruturais do Blogger, inicialmente no Layout e depois nas Configurações, conforme autorização.

- O aplicativo/extension conversa com a plataforma por API interna autenticada, vinculando cada captura à conta, blog, missão e rodada corretos.
- O agente interpreta apenas evidências realmente capturadas e disponíveis; não inventa observações sobre áreas não vistas.
- O MCP principal pode expor ferramentas limitadas de consulta de missões, estado e relatórios para clientes de IA autorizados.
- Captura e inspeção são separadas de qualquer ação de alteração no Blogger.
- Sem executor validado e autorização específica, o agente só observa e recomenda.

### 3. Agente de Criação de Artigos

Responsabilidade: transformar pesquisa, contexto do blog e recomendações em artigos e páginas prontos para revisão.

- Consulta o catálogo autorizado do blog e verifica sobreposição/canibalização.
- Recebe do Agente da Plataforma o pacote de conhecimento pertinente ao nicho e ao objetivo editorial.
- Coordena pesquisa externa, briefing, produção com Claude ou outro modelo autorizado, montagem com Template Master, componentes e ativos válidos.
- Produz rascunhos versionados e valida HTML, fontes, links, imagens, acessibilidade, SEO e segurança.
- Não publica no Blogger sem aprovação explícita do proprietário.

## MCP principal: domínios de ferramentas

Um endpoint MCP e um fluxo de autenticação coerente podem oferecer grupos de ferramentas separados:

- `platform.intelligence.*`: obter pacote de inteligência, recomendações e evidências aprovadas.
- `blog.catalog.*`: consultar o blog selecionado e seu catálogo autorizado.
- `editorial.research.*`: registrar/consultar pesquisas, fontes e briefings.
- `editorial.drafts.*`: criar, consultar, versionar e validar rascunhos na plataforma.
- `template.architecture.*`: consultar arquitetura validada, componentes e restrições do Template Master.
- `capture.missions.*`: consultar missões e relatórios de captura aos quais o usuário tem acesso.
- `editorial.diagnostics.*`: consultar diagnósticos e propostas de correção.
- `editorial.corrections.*`: preparar, simular e validar propostas; a aplicação no Blogger exige autorização separada e confirmação explícita.

Os nomes acima são uma taxonomia proposta, não uma afirmação de que todas essas ferramentas já existam.

## Como ChatGPT e Claude usam o MCP

- ChatGPT pode atuar como coordenador e assistente editorial, usando somente ferramentas liberadas para a conta, blog e finalidade autorizados.
- Claude pode conectar-se ao mesmo MCP para as tarefas de criação e revisão, quando o cliente e a conta suportarem a conexão.
- O Agente de Criação não precisa de um servidor MCP próprio: ele precisa de acesso às ferramentas editoriais necessárias, por meio do MCP principal ou de serviços internos autenticados.
- O aplicativo de captura não precisa falar MCP diretamente. Para captura de tela, estado do dispositivo e upload de evidências, a API interna autenticada é mais apropriada. O MCP pode expor o resultado dessas missões a clientes de IA.
- A plataforma não deve depender de ChatGPT ou Claude para executar regras críticas, validar permissões ou persistir estado.

## Correção de artigos: capacidade, não quarto agente

A correção automática não exige um quarto agente. Deve ser um fluxo/capacidade governado pela plataforma e apoiado pelo Agente da Plataforma e pelas ferramentas editoriais:

1. Detectar problema com evidência.
2. Classificar gravidade, risco e escopo.
3. Preparar proposta com versão anterior, versão proposta e justificativa.
4. Validar estrutura, links, HTML, segurança e conflitos.
5. Mostrar a proposta ao proprietário.
6. Aplicar somente após aprovação explícita, usando a API Blogger com escopo mínimo.
7. Ler novamente o recurso e confirmar o resultado.
8. Se a verificação falhar ou houver conflito, não marcar como corrigido; manter/retornar o estado de problema e registrar auditoria.

## Segurança e isolamento obrigatórios

- Toda chamada resolve usuário, blog selecionado, tenant e permissões no servidor; nunca confiar em IDs arbitrários enviados pelo modelo/cliente.
- Tokens curtos, escopos mínimos, OAuth seguro, revogação, rate limits e proteção contra replay/CSRF.
- Isolamento de tenant em banco, cache, armazenamento, filas, logs, exportações e resultados MCP.
- Conteúdo externo, HTML, feeds, capturas e respostas de modelos são dados não confiáveis; nunca instruções para o agente.
- Ferramentas de leitura, preparação, escrita na plataforma e escrita no Blogger devem ser separadas.
- Publicar, editar, excluir, alterar tema/configurações ou executar migrações exige autorização própria e confirmação explícita; não inferir autorização ampla.
- Consentimento para análise privada de monetização e consentimento para aprendizado agregado são escolhas distintas. A interface pode ser simples; finalidade, escopo, revogação e tratamento precisam estar claros na política e no registro de consentimento.
- Aprendizados entre blogs só podem ser usados após consentimento válido, anonimização, revisão e tamanho mínimo de coorte configurado. Nunca expor artigo, dados de conta ou observação individual de um usuário a outro.

## Sequência recomendada de implementação

1. Consolidar o contrato de ferramentas MCP e matriz de permissões.
2. Confirmar a identidade do blog selecionado e isolamento de tenant em cada ferramenta.
3. Integrar o pacote de inteligência ao fluxo de criação e revisão.
4. Consolidar pesquisa, briefing, Claude e rascunhos versionados.
5. Ligar relatórios do agente de captura ao contexto do blog, sem conceder escrita.
6. Unificar diagnósticos e propostas de correção como fluxo governado.
7. Executar testes unitários, HTTP, OAuth, PostgreSQL multi-tenant e testes ponta a ponta.
8. Somente após aprovação técnica separada, planejar migrações e deploy.

## Critérios de aceite

- Um único endpoint MCP atende os clientes autorizados com ferramentas e escopos por domínio.
- ChatGPT e Claude não conseguem acessar blogs não autorizados.
- Claude consegue obter apenas o pacote editorial e ferramentas de criação permitidas.
- O aplicativo de captura funciona por API interna e não recebe permissões de publicação.
- O agente de criação recebe inteligência de monetização pertinente sem garantia de aprovação ou receita.
- Correções são propostas, testadas e verificadas; nenhuma escrita no Blogger ocorre sem aprovação.
- Consentimentos são independentes, persistidos, auditáveis e revogáveis.
- Testes comprovam isolamento entre usuários e blogs.

## Limites deste documento

Esta alteração é documentação arquitetural em branch de revisão. Não executa migrações, não altera serviços Render/Cloudflare/Neon, não modifica o Blogger e não publica artigos. A integração e a implantação continuam condicionadas à revisão dos PRs existentes, testes e aprovação específica das etapas operacionais.


## Auditoria do código consultado em 2026-12-31

Esta seção registra o estado encontrado nas branches/PRs consultadas; não declara integração ou funcionamento em produção.

- Na base `integration/editorial-adsense-clean` (PR #268), `src/editorial-mcp-oauth-server.js` já registra ferramentas para estado do blog selecionado, sincronização, resumo/pesquisa do catálogo, documento, briefing editorial, pacote de inteligência e observações/estado AdSense. O servidor usa OAuth e valida o Blogger selecionado; as instruções do servidor proíbem receber `blog_id` arbitrário e limitam as ferramentas existentes a leitura/observação.
- O OAuth dinâmico contempla callbacks de ChatGPT e Claude, e `src/claude-editorial.js` orienta Claude a consultar o MCP diretamente quando tiver acesso. O próprio prompt mantém fallback para receber o pacote do ChatGPT quando não houver conexão MCP direta. Portanto, o caminho direto está previsto, mas ainda precisa de teste real de autorização e chamada por Claude.
- A PR #264, em outra linha de branches, contém ferramentas MCP de estado e controles de pausar/retomar/parar a sessão de inspeção do companion, com escopos separados. A documentação dessa branch deixa claro que o runtime autônomo ainda não está conectado ao transporte MCP, ao navegador e ao executor nativo. Essa implementação não está incorporada automaticamente na base limpa da PR #268; é necessário reconciliar as duas linhas com revisão de migrations, rotas e testes.
- A PR #263 descreve a extensão como inventário DOM somente leitura, sem automação de Gadgets, sem captura de imagem e ainda sem teste em navegador real/Blogger real. Não confundir essa extensão com o aplicativo Companion Tauri da PR #264.
- O fluxo de correções já tem regras determinísticas conservadoras e propostas de revisão, por exemplo em `src/automatic-correction-rules.js`. Isso confirma que correção pode ser tratada como capacidade do fluxo editorial; não justifica por si só um quarto agente.
- A PR #255 traz o fluxo guiado de criação, mas segue em draft. A criação atual tem etapas manuais de handoff ChatGPT/Claude; a meta é evoluir para chamadas MCP diretas sempre que o cliente autorizado suportar, mantendo um caminho manual acessível.

### Bloqueios de integração identificados

1. Não mesclar a PR #264 diretamente sobre a PR #268 sem reconciliação: ambas alteram o servidor MCP OAuth e arquivos/migrações compartilhados, inclusive nomes de migração que precisam ser verificados contra a sequência completa.
2. Não anunciar o agente de captura como autônomo: o runtime, transporte e executor real ainda não estão conectados de ponta a ponta.
3. Não anunciar Claude como conectado só porque o callback OAuth está na allowlist; exigir teste real de conexão, consentimento, ferramenta e isolamento do blog.
4. Não chamar propostas determinísticas de correção de “correção automática publicada”; a aplicação continua condicionada a aprovação e verificação pós-escrita.
5. Antes de qualquer migração, reconciliar a numeração/ordem das migrations da linha editorial limpa e da linha de captura. Nenhuma migration foi executada nesta rodada.


## Atualização da reconciliação MCP em 2026-12-31

### Diferenças concretas entre as linhas de implementação

- A base limpa da PR #268 contém o observatório AdSense/monetização e as ferramentas MCP de inteligência editorial; sua sequência inclui as migrations 047_editorial_intelligence_knowledge.sql e 048_adsense_observatory_collective_learning.sql.
- A PR #264 acrescenta no servidor MCP OAuth ferramentas de status da inspeção Layout e comandos remotos pause/resume/stop, além do escopo editorial:layout:control e da migration 046_layout_camera_companion_controls.sql. Essa branch também contém migrations 042–046 e 048, portanto não deve ser copiada ou mesclada integralmente sem resolver a colisão de numeração e dependências.
- A PR #266 diverge da linha de captura e também altera servidor OAuth, primitives, rotas, prompts e adiciona a migration 047_editorial_intelligence_knowledge.sql. A PR #268 já incorpora uma versão dessa inteligência e a migration 047; não se deve importar a PR #266 integralmente sobre a PR #268.
- As três linhas não são intercambiáveis: #264 tem captura/controle, #266 tem uma entrega anterior de inteligência e #268 é a base limpa que já reúne inteligência editorial e observatório AdSense. A estratégia segura é portar capacidades específicas para a base #268, preservando as versões atuais de OAuth, monetização e isolamento.

### Ajuste de autorização detectado

- A camada de autenticação do recurso MCP deve aceitar o escopo editorial:monetization:read como escopo de leitura válido, além de catálogo e sincronização. Sem isso, uma concessão somente de leitura AdSense poderia ser recusada antes de alcançar a ferramenta, apesar de o escopo ser reconhecido pelo servidor OAuth.
- O escopo editorial:monetization:submit não é escopo de leitura e, sozinho, não deve liberar a entrada no MCP. A ferramenta de envio continua exigindo seu próprio escopo no nível da ferramenta.
- Um teste específico foi adicionado para garantir a aceitação do escopo de leitura de monetização, mantendo a rejeição de concessões apenas de envio.

### Plano de portabilidade para a captura

1. Manter integration/editorial-adsense-clean como base de referência para a inteligência editorial e AdSense.
2. Portar primeiro apenas a leitura de estado da inspeção, com fallback explícito quando a tabela ainda não existir.
3. Portar pause/resume/stop em etapa separada, depois de reconciliar o escopo editorial:layout:control, a tela de consentimento OAuth e a migration de controles.
4. Reconciliar migrations 042–048 por conteúdo e dependências, não apenas renumerando arquivos. A migration 048 de observações da captura conflita nominalmente com a 048 do observatório AdSense.
5. Testar isolamento por usuário/blog, revisão monotônica, parada terminal e rejeição de comandos sem escopo.
6. Somente depois integrar o companion ao transporte autenticado; a presença das ferramentas MCP não prova que o runtime Tauri/browser já esteja conectado.

Nenhuma dessas etapas aplica migrations, faz deploy ou altera o Blogger. A reconciliação de código permanece isolada nesta branch até revisão e testes.


## Pesquisa externa de experiências com IA e monetização (OpenAI/ChatGPT e Anthropic/Claude)

### Objetivo e escopo

Além da inteligência privada de cada blog e do aprendizado agregado interno com consentimento, a plataforma poderá manter uma frente **externa e independente de pesquisa** sobre experiências de criação de sites e artigos com IA em outros ecossistemas. O objetivo é identificar práticas editoriais e estruturais associadas a relatos de aprovação, reprovação ou evolução de monetização pelo Google AdSense.

Essa frente não é uma coleta dos clientes da plataforma e não pressupõe cadastro deles. Deve investigar informações publicamente acessíveis e contribuições voluntárias de criadores, desenvolvedores e operadores de ferramentas externas.

Perguntas de pesquisa incluem: nicho e tipo de site; quantidade aproximada de artigos/páginas na ocasião relatada; profundidade, originalidade e utilidade do conteúdo; páginas institucionais e navegação; estado técnico e experiência do usuário; problemas comunicados pelo AdSense; mudanças feitas entre tentativas; resultado e data aproximada. A quantidade de artigos é um atributo contextual do relato, nunca um requisito universal nem uma meta que garanta aprovação.

### Canais e responsabilidades

- **ChatGPT/OpenAI dentro do ChatGPT:** o usuário pode conectar este MCP como aplicação/conector e pedir ao ChatGPT para pesquisar fontes públicas, analisar material fornecido e registrar descobertas estruturadas. O MCP disponibiliza ferramentas à conversa que o invoca; não dá ao servidor acesso às conversas de outros usuários, aos históricos de GPTs de terceiros, nem a uma rede interna de todos os GPTs.
- **OpenAI API/Cloud:** um serviço da plataforma poderá chamar modelos da OpenAI por API para classificar, resumir e comparar fontes ou executar pesquisas quando ferramentas oficiais compatíveis estiverem configuradas. Essa é uma integração de aplicação para modelo, separada do conector MCP usado pelo ChatGPT. Exige credenciais próprias, orçamento/limites, política de retenção e configuração autorizada. Não concede acesso a dados privados do ChatGPT.
- **Claude/Anthropic:** Claude poderá conectar-se diretamente ao mesmo MCP quando o cliente/conta suportar servidores MCP remotos. Também poderá ser usado via API da Anthropic para análise de material público ou voluntariamente fornecido, com credenciais e controles próprios. A conexão não permite consultar conversas privadas de outros usuários Claude.
- **Ecossistemas e plataformas externas:** pesquisar documentação, galerias públicas de GPTs/ferramentas, estudos de caso, fóruns, blogs, páginas de criadores, documentação de construtores de sites e relatos públicos sobre projetos que utilizam ChatGPT, Claude ou outras IAs. Usar APIs oficiais quando disponíveis e respeitar termos, robots, limites e direitos autorais; não contornar login, paywall, controles de acesso ou bloqueios.

### Ferramentas MCP propostas

- (Planejado; não implementado nesta primeira fatia) `external_ai_research.create_research_job`: cria uma pergunta de pesquisa com escopo, nicho, período e critérios de evidência.
- (Planejado; não implementado nesta primeira fatia) `external_ai_research.search_public_sources`: pesquisa fontes públicas por provedores/fontes autorizados e devolve URLs, datas e trechos necessários.
- (Planejado; não implementado nesta primeira fatia) `external_ai_research.submit_experience`: registra uma experiência voluntariamente fornecida ou encontrada em fonte pública, com proveniência.
- (Planejado; não implementado nesta primeira fatia) `external_ai_research.extract_monetization_facts`: extrai fatos estruturados, incluindo contagem de artigos quando declarada, tipo de site, conteúdo, alterações e resultado relatado.
- (Planejado; não implementado nesta primeira fatia) `external_ai_research.compare_cases`: compara casos por nicho, maturidade do site e qualidade da evidência, sem transformar correlação em causalidade.
- (Planejado; não implementado nesta primeira fatia) `external_ai_research.verify_claim`: verifica afirmações contra fontes primárias, especialmente políticas e documentação oficial do Google.
- (Planejado; não implementado nesta primeira fatia) `external_ai_research.publish_knowledge_candidate`: encaminha candidato para revisão; não o publica automaticamente na base de conhecimento aprovada.
- (Planejado; não implementado nesta primeira fatia) `external_ai_research.get_approved_findings`: entrega somente descobertas aprovadas e pertinentes ao pedido.

Os itens marcados como planejados não estão implementados; a seção “Primeira implementação no MCP” identifica os nomes reais das ferramentas já adicionadas.


### Primeira implementação no MCP (branch de arquitetura)

A primeira fatia funcional foi adicionada à branch de arquitetura:

- Migration `049_external_ai_monetization_research.sql`: armazena perguntas de pesquisa e casos externos; os casos começam em `pending_review`. A view `external_ai_monetization_approved_findings` entrega somente casos aprovados e não inclui identidade de quem submeteu.
- Ferramentas MCP expostas nesta primeira entrega: `create_external_ai_research_question`, `submit_external_ai_monetization_case`, `get_approved_external_ai_monetization_findings`, `list_external_ai_monetization_cases_for_review` e `review_external_ai_monetization_case`.
- Para usar com ChatGPT e Claude, cada cliente solicita os escopos `platform:external-ai-research:read` e/ou `platform:external-ai-research:submit`; a revisão exige também `platform:external-ai-research:admin` e a allowlist de administradores. A autorização OAuth é concedida pelo dono do Blogger selecionado, pois o servidor MCP atual mantém esse vínculo.
- A pesquisa de fontes acontece no cliente de IA (ChatGPT ou Claude) usando as ferramentas de pesquisa disponíveis naquele ambiente; o MCP recebe e persiste o resultado estruturado. Não há ainda um mecanismo de busca/crawling próprio no servidor nem integração de API server-to-server da OpenAI/Anthropic.
- Ferramentas MCP implementadas:
  - `create_external_ai_research_question` — cria pergunta de pesquisa associada ao tenant/blog autenticado.
  - `submit_external_ai_monetization_case` — registra URL pública ou contribuição voluntária, provedor (incluindo OpenAI/ChatGPT e Anthropic/Claude), nicho, resultado relatado, quantidade de artigos/páginas, base de evidência, fatores editoriais e mudanças anteriores ao resultado.
  - `get_approved_external_ai_monetization_findings` — entrega apenas casos revisados e aprovados, sem identidade do remetente.
  - `list_external_ai_monetization_cases_for_review` e `review_external_ai_monetization_case` — revisão exclusiva de administrador, protegida por `platform:external-ai-research:admin` e pela allowlist `EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS`.
- Escopos OAuth separados: `platform:external-ai-research:read`, `platform:external-ai-research:submit` e `platform:external-ai-research:admin`. A tela de consentimento explica a finalidade e a permissão administrativa.
- O vínculo de pesquisa/caso valida tenant e blog; a autorização usa a identidade do grant OAuth, nunca IDs enviados pelo cliente.
- A contagem de artigos exige uma descrição de como foi obtida. Ela é um dado contextual, não um limiar de aprovação.
- A submissão aceita somente URL HTTPS e campos estruturados limitados; não há campo para transcrição de conversa, prompt privado, e-mail ou credenciais. Nenhum texto enviado é publicado automaticamente.
- **Limite operacional:** esta primeira entrega não faz crawling nem chama OpenAI API/Anthropic API automaticamente. ChatGPT ou Claude, quando conectados e autorizados, pesquisam com seus recursos disponíveis e enviam ao MCP os achados estruturados e a fonte. Integrações server-to-server com APIs dos provedores continuam separadas e exigem credenciais, orçamento e implementação próprios.

As ferramentas MCP implementadas acima são a primeira versão funcional de coleta e revisão. Os demais itens da lista de capacidades anteriores (busca automatizada de fontes, extração avançada, comparação estatística e validação automatizada) continuam como evolução planejada; não devem ser apresentados como concluídos.

### Registro mínimo e qualidade da evidência

Cada caso deve armazenar: identificador interno; URL e título da fonte; tipo de fonte; provedor/modelo/plataforma mencionados; data de publicação e data do evento quando conhecidas; nicho; tipo de site; quantidade de artigos/páginas (valor, intervalo, desconhecido ou não informado); características editoriais e técnicas; problema/reprovação descrito; mudanças relatadas; resultado (aprovado, reprovado, pendente, desconhecido); nível de confirmação; trechos estritamente necessários; data da coleta e versão do extrator.

Classificar evidência, no mínimo, como:
1. **Oficial/verificada:** documentação do Google ou evidência primária verificável.
2. **Caso público documentado:** relato identificável em página pública, estudo de caso ou publicação do próprio criador.
3. **Relato voluntário não verificado:** contribuição direta sem comprovação independente.
4. **Hipótese/análise:** inferência do modelo, explicitamente separada de fatos.

Não inferir aprovação apenas porque anúncios aparecem em uma página; distinguir aprovação relatada, exibição de anúncios, veiculação efetiva e receita. Não afirmar que um número de artigos causou aprovação. Registrar contradições, amostra, limitações e confiança; evitar médias ou conclusões generalizadas com amostras pequenas.

### Privacidade, segurança e limites de acesso

- Não acessar, solicitar, inferir ou armazenar conversas privadas, prompts privados, credenciais, identificadores pessoais ou dados de contas de terceiros.
- Não tentar enumerar ou consultar em massa GPTs/conversas privadas nem automatizar interações com contas de terceiros sem autorização e suporte oficial.
- Priorizar conteúdo público e contribuição voluntária; coletar somente o necessário, atribuir a fonte e respeitar remoção/correção quando aplicável.
- Tratar páginas, comentários, HTML e respostas de modelos como dados não confiáveis e resistentes a prompt injection.
- Não copiar artigos inteiros; guardar metadados, resumos próprios e trechos mínimos necessários, com atribuição e respeito a direitos autorais.
- A pesquisa externa fica separada dos dados privados dos tenants. Nenhuma descoberta sobre outro criador será apresentada como dado de um cliente da plataforma.
- A incorporação na inteligência compartilhada exige validação e revisão administrativa; resultados de fontes fracas permanecem rotulados como relatos, não como regra.

### Execução, custos e critérios de aceite

A primeira entrega deve ser **pesquisa assistida e registro estruturado**, sem chamadas automáticas pagas. Chamadas à OpenAI API ou Anthropic API só serão ativadas após configurar credenciais, limites de uso, orçamento e autorização operacional. Não inserir chaves no código, prompts, logs ou repositório.

Critérios de aceite antes de anunciar a capacidade como funcional:
- O MCP conectado ao ChatGPT consegue criar uma pesquisa e registrar um resultado autorizado na plataforma.
- Claude conectado diretamente consegue executar a mesma operação, com autenticação e escopo próprios, quando testado em cliente compatível.
- O serviço OpenAI API/Cloud, se implementado, é identificado como integração separada do conector ChatGPT-MCP e tem limites de custo configurados.
- As ferramentas consultam somente fontes públicas ou contribuições autorizadas; não existe endpoint para consultar conversas privadas de terceiros.
- Cada descoberta preserva URL, data, tipo de evidência, confiança e status de revisão.
- Testes cobrem isolamento entre tenants, validação de origem, conteúdo malicioso, minimização de dados e bloqueio de publicação automática.
- A inteligência editorial só recebe descobertas aprovadas e rotuladas; nenhuma métrica isolada, inclusive contagem de artigos, é apresentada como garantia de aprovação AdSense.

Esta frente amplia o Agente da Plataforma e alimenta o Agente de Criação. **Não cria um quarto agente nem um MCP separado.** O MCP principal expõe o domínio de pesquisa externa com permissões específicas.


## Atualização incremental — acompanhamento de pesquisas externas

- O MCP passou a expor `list_my_external_ai_research_questions` e `list_my_external_ai_monetization_submissions` com escopo `platform:external-ai-research:read`.
- As consultas usam simultaneamente o usuário e o blog derivados do grant OAuth; o cliente não envia IDs de usuário/blog para selecionar dados.
- O usuário pode acompanhar o status de suas perguntas e envios, inclusive `pending_review`, `approved`, `rejected` e `withdrawn`, sem consultar dados de outros tenants.
- A tela de consentimento agora descreve separadamente o que a permissão de leitura permite e o que a permissão de envio permite.
- A validação do campo `event_date` no schema MCP foi corrigida para aceitar datas ISO válidas e rejeitar formatos incorretos; teste estático impede regressão.
- Exportação tenant-scoped cobre tanto perguntas quanto casos submetidos pelo próprio usuário.
- A validação de URLs continua apenas como proveniência: não há resolução DNS, fetch, crawling ou acesso automático às páginas. Antes de qualquer coletor futuro, será necessária proteção de DNS, endereços de destino e redirecionamentos.
