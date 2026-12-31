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
