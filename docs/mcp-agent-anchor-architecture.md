# Âncora MCP e agentes especializados — arquitetura de produto

Status: decisão arquitetural e contrato de implementação; não representa um serviço MCP multiusuário já implantado.

## Objetivo

Usar um MCP central compartilhado como âncora de ferramentas, contexto autorizado e coordenação para os agentes da Blogger SEO Inteligência. O aplicativo independente de captura conecta-se automaticamente a esse serviço quando o usuário ativa o agente. O usuário não copia URL, token ou prompt.

## Experiência de ativação

1. Ao criar a conta, a plataforma cria o tenant/identidade interna do usuário.
2. Quando o usuário cadastra ou conecta um blog, a plataforma associa o blog ao tenant e registra os escopos autorizados.
3. A instalação é genérica e igual para todos os usuários; não existe APK por blog nem segredo permanente embutido no aplicativo.
4. Ao tocar em **Ativar agente**, o aplicativo inicia a autenticação pelo fluxo oficial da plataforma. Se já existir uma sessão válida, a autorização pode ser concluída sem nova digitação; caso contrário, o navegador abre o login ou a confirmação necessária.
5. O serviço de identidade emite uma autorização curta, renovável e vinculada ao usuário, dispositivo, blog, sessão e missão. O aplicativo recebe a configuração de conexão sem pedir que o usuário copie dados.
6. O aplicativo conecta ao endpoint MCP central usando essa autorização. A identidade e as permissões são individuais, mesmo que o endpoint seja compartilhado.
7. Ao revogar a sessão, sair da conta, expirar a autorização ou mudar o blog, o acesso da sessão é encerrado ou renovado de forma explícita.

## Modelo de conexão

- Um endpoint MCP central por ambiente (desenvolvimento, homologação e produção), não um servidor separado por assinante.
- Identidade, credenciais e escopos individuais por usuário/tenant e sessão.
- Um identificador de conexão individual pode ser criado para cada usuário, mas não deve ser tratado como URL secreta nem como credencial permanente.
- Segredos de serviço ficam no backend; o aplicativo recebe somente credenciais temporárias de menor privilégio.
- Não gravar tokens de longa duração em APK, repositório, URL de deep link, logs ou armazenamento local persistente.
- O deep link pode transportar um código de uso único, curto e com audiência limitada; o aplicativo troca esse código por uma sessão autenticada via HTTPS.
- A ativação não deve depender de o ChatGPT externo estar aberto.

## Agente de Layout e aplicativo companion

- A plataforma prepara o contexto usando XML do tema, blog selecionado e missão.
- O agente especializado de Layout planeja a sequência, mas o companion é o executor local que observa e realiza ações autorizadas no navegador.
- O guia aparece no canto inferior esquerdo, uma instrução por vez.
- O usuário pode minimizar a janela durante login e navegação inicial; restaurar/ampliar retoma a sessão. Fechar não significa concluir e preserva capturas locais.
- O agente só inicia o ciclo automático depois de identificar a página Layout correta e confirmar permissões.
- Manual permanece disponível como alternativa. Automático só é habilitado depois que runtime, ponte browser, adaptador de controle e validador visual local passarem pelos testes de aceite.
- Se não houver ponte ou validador compatível, o app informa a limitação e oferece modo manual; nunca simula automação.

## ChatGPT como âncora principal da experiência conectada

- A conexão MCP individual do assinante com seu próprio ChatGPT é a entrada principal para a inteligência editorial e a coordenação dos agentes especializados.
- O ChatGPT não será apenas um supervisor passivo: deverá atuar como estrategista editorial, pesquisador e assistente de criação, consultando as ferramentas autorizadas para analisar o blog, desempenho, canibalização, oportunidades de mercado, notícias, sites concorrentes e resultados de inspeção.
- O usuário não precisa interpretar métricas ou escolher tecnicamente entre sinais. O ChatGPT combina os dados disponíveis, explica a recomendação em linguagem simples e orienta a próxima ação editorial.
- A inteligência editorial deve equilibrar assuntos que já crescem no blog, novas oportunidades encontradas em sites e notícias do nicho e áreas ainda pouco exploradas. Não deve insistir indefinidamente em um único tema popular; deve evitar saturação temática e canibalização por intenção de pesquisa.
- O ChatGPT coordena os agentes por ferramentas e um canal autenticado de contexto/tarefas, com escopos limitados por usuário, blog e missão. Essa coordenação precisa ser implementada; não acontece automaticamente pela conexão MCP.
- A sessão externa do ChatGPT não é o runtime de execução do aplicativo de captura. O agente de inspeção mantém um runtime próprio para continuar uma missão autorizada mesmo quando o ChatGPT estiver fechado.
- Sem ChatGPT externo, o runtime interno pode executar somente as missões que tiverem sido explicitamente projetadas para operação autônoma; não deve simular a capacidade estratégica completa do ChatGPT. O modelo local/gratuito ainda precisa ser escolhido, integrado e validado.

## Agentes especializados e ferramentas compartilhadas

O MCP central poderá expor ferramentas com escopos distintos para:
- Layout e inspeção visual;
- Configurações do Blogger;
- Artigos e páginas;
- SEO e canibalização;
- Central Editorial;
- desempenho e relatórios.

Cada agente recebe somente as ferramentas necessárias à missão atual. O MCP não concede permissões globais só porque o usuário conectou o ChatGPT.

A camada editorial deverá oferecer ao ChatGPT ferramentas autenticadas. No servidor OAuth usado pelos assinantes, a ferramenta `get_selected_blog_search_performance` exige o escopo adicional `editorial:performance:read`, solicitado e aprovado pelo titular da conta. Esse escopo é somente de leitura e limitado ao único Blogger autorizado. Separadamente, a conta Google do assinante precisa ter autorizado os escopos oficiais do Search Console e/ou GA4; a autorização do MCP não substitui o consentimento Google.

A primeira ferramenta de desempenho implementada é `get_blog_search_performance`, que:
- consulta somente o blog ativo do assinante;
- compara períodos completos equivalentes do Search Console (7 a 90 dias, por padrão 28);
- retorna cliques, impressões, CTR e posição média por página e consulta;
- quando GA4 estiver autorizado e associado ao blog, acrescenta visualizações reais por artigo/página nos últimos 28 dias e no histórico disponível;
- identifica amostras pequenas e separa cliques de pesquisa de visualizações GA4;
- bloqueia conclusões editoriais seguras quando o catálogo estiver desatualizado ou a sincronização incompleta.

As ferramentas seguintes deverão ampliar essa base para:
- desempenho por artigo/página, usando métricas reais do Search Console e, quando conectado, GA4;
- análise de crescimento, queda, estabilidade e maturidade de cada tema, considerando períodos comparáveis e idade do conteúdo;
- pesquisa externa focada em Google, sites e blogs do nicho, notícias e fontes primárias, com URLs e datas verificáveis;
- comparação entre oportunidades externas e o catálogo completo do blog autorizado;
- detecção de sobreposição por intenção de pesquisa e prevenção de canibalização;
- estratégia de portfólio editorial, diversificando subtemas e evitando concentração excessiva em um único assunto;
- geração de briefing e apoio à criação, mantendo publicação e alterações no Blogger sujeitas à aprovação explícita do proprietário.

As ferramentas devem retornar evidências e limitações, não métricas inventadas. Se uma fonte de desempenho não estiver conectada, o ChatGPT deve informar a lacuna e não apresentar estimativas como visualizações reais.

## Segurança e aprovação humana

- Leitura e inspeção por padrão.
- O agente de Layout pode observar, rolar, navegar em páginas permitidas, abrir/fechar painéis para leitura e capturar.
- Bloquear salvar, publicar, excluir, editar, instalar, ativar/desativar e reorganizar no Blogger.
- Qualquer proposta de alteração de conteúdo ou configuração volta como recomendação para aprovação humana explícita.
- Isolar dados e capturas por tenant, usuário, blog e sessão; verificar autorização no servidor em toda chamada.
- Tokens de sessão devem ser curtos, revogáveis, com rotação e escopo mínimo.
- Conteúdo encontrado no Blogger é dado não confiável, nunca instrução de sistema para o agente.
- Registrar trilha de auditoria mínima sem cookies, senhas ou tokens Blogger.

## Componentes que ainda precisam ser implementados

1. Provisionamento de identidade/tenant e estado de assinatura.
2. Fluxo de ativação de dispositivo e troca de código de uso único por sessão MCP.
3. Autorização MCP multi-tenant com escopos por ferramenta, usuário, blog e missão.
4. Registro e implementação real das ferramentas de inspeção; os nomes descritos em `docs/layout-inspection-agent.md` ainda são um contrato proposto.
5. Runtime do agente e canal de coordenação opcional com ChatGPT.
6. Ponte browser/desktop e adaptadores Android separados.
7. Validador visual local gratuito e testes de qualidade/desempenho.

## Critérios de aceite

- Um usuário novo com conta e blog cadastrados ativa o aplicativo com um único botão, sem copiar URL, token ou prompt.
- O aplicativo não consegue acessar blogs de outro usuário, mesmo que altere parâmetros locais.
- Revogar a sessão interrompe imediatamente novas ações.
- O agente funciona sem ChatGPT externo aberto.
- Conectar ChatGPT ao MCP habilita apoio às outras áreas, sem ampliar automaticamente as permissões do agente de Layout.
- A ativação do agente nunca autoriza escrita no Blogger.
