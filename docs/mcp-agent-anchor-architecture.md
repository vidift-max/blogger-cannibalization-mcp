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

## ChatGPT como supervisor opcional

- Quando o usuário conecta o MCP ao ChatGPT, o ChatGPT pode usar ferramentas autorizadas para analisar artigos, páginas, canibalização, SEO, planejamento editorial e resultados de inspeção.
- O ChatGPT pode fornecer análise e orientação ao agente quando existir um canal de coordenação autenticado e implementado.
- A sessão do ChatGPT não é o runtime do agente e não deve ser necessária para manter a captura em andamento.
- Sem ChatGPT externo, o agente interno continua com seu próprio runtime. O modelo local/gratuito ainda precisa ser escolhido, integrado e validado; não declarar essa capacidade pronta antes dos testes.

## Agentes especializados e ferramentas compartilhadas

O MCP central poderá expor ferramentas com escopos distintos para:
- Layout e inspeção visual;
- Configurações do Blogger;
- Artigos e páginas;
- SEO e canibalização;
- Central Editorial;
- desempenho e relatórios.

Cada agente recebe somente as ferramentas necessárias à missão atual. O MCP não concede permissões globais só porque o usuário conectou o ChatGPT.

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
