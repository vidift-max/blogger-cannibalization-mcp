# Continuidade da plataforma — 2027-01-01 (rodada seguinte)

## Escopo desta revisão
Branch `integration/layout-camera-foundation`, PR #275, head `680c08b16922a9154e7f16e02481764f93487c1f`. Revisão somente de código, testes e workflows. Nenhuma migração foi aplicada ao Neon principal; nenhum deploy, merge ou write no Blogger foi executado.

## Dez rodadas desta etapa

1. **Builds do Companion:** workflow multiplataforma #53197142744 foi acompanhado. Linux e macOS chegaram ao build nativo Tauri; Windows concluiu interface e testes comuns e estava executando os testes nativos no momento da revisão.
2. **Testes PostgreSQL:** workflow #53197133887 concluiu com sucesso os seis testes de importação, ciclo de propostas e migrações 038–039, 041–046, 047–050.
3. **Validação geral:** workflow #53197142798 concluiu com sucesso sintaxe JavaScript e testes automatizados.
4. **Cloudflare Worker:** check de build do `blogger-editorial-catalog-sync` concluiu com sucesso.
5. **Inventário MCP:** servidor OAuth MCP registra 21 ferramentas para status, catálogo, briefing editorial, pesquisa externa, casos de monetização, AdSense, desempenho e inspeção/controle do Layout.
6. **ChatGPT:** `src/chatgpt-editorial.js` constrói instruções para buscar o briefing MCP antes da pesquisa pública; continua sendo um fluxo acionado pelo cliente de IA, não um pesquisador autônomo em background.
7. **Claude:** `src/claude-editorial.js` prepara pacote editorial, normaliza fontes HTTPS e valida componentes/HTML; não prova que a plataforma execute Claude autonomamente.
8. **Monetização externa:** `src/external-ai-monetization-research.js` valida e registra relatos/fontes; o módulo declara que não busca a URL nem acessa conversas privadas. É necessário alimentar e revisar casos públicos/voluntários.
9. **AdSense e performance:** observatório distingue prontidão, código, solicitações, impressões e relatórios; Search Console/GA4 são ferramentas MCP protegidas por escopo. Consentimento e credenciais reais ainda precisam ser testados no ambiente habilitado.
10. **OAuth e isolamento:** há rotas de consentimento, seleção persistida do Blogger (migration 027), tokens e revogação por família, checagem de ownership e ferramentas sem argumento blog_id. O design ainda exige prova ponta a ponta com ChatGPT e Claude reais e configuração correta de resource URL/secrets no ambiente.

## Estado dos checks observado
- `restore-integration` #53197133887: sucesso.
- `validate` #53197142798: sucesso.
- Cloudflare Worker build: sucesso.
- Companion multiplataforma #53197142744: em execução no último polling; não declarar os três builds finais aprovados até todos terminarem.
- PR #275: aberto e draft; não mesclado.

## Lacunas que continuam bloqueando a conclusão

- Não há orquestração autônoma comprovada dos três agentes. Existem papéis, módulos, prompts e ferramentas MCP; falta um coordenador de tarefas com estados, atribuição, retomada, supervisão e auditoria ponta a ponta.
- Não há coletor próprio contínuo de pesquisa web. ChatGPT/Claude pesquisam quando acionados; a plataforma armazena perguntas/casos e achados aprovados.
- A integração externa MCP precisa de teste real de autorização, token, refresh, revogação, troca de Blogger e uso do transporte com os dois clientes. Não confundir rotas/testes unitários com conexão real.
- AdSense depende de consentimento OAuth específico e credenciais válidas; estado de conta não deve ser inferido do catálogo.
- Pesquisa externa de monetização precisa de casos documentados e aprovados; não usar relatos não verificados como regra.
- A captura Layout ainda precisa ser validada ponta a ponta em navegador/dispositivo real; este workflow de Companion desktop não valida Android MediaProjection.
- Migrações 025–027 e 038–050 foram testadas em banco efêmero nos workflows pertinentes, mas não aplicadas ao Neon principal.
- Serviços Render continuam sem atualização comprovada para este head.

## Próximas ações seguras
1. Aguardar conclusão dos três builds Companion e corrigir falhas concretas.
2. Fazer teste ponta a ponta OAuth em ambiente isolado com ChatGPT e Claude, incluindo revogação e troca de Blogger.
3. Implementar/validar o orquestrador explícito dos agentes; manter humano no loop para aprovação editorial e qualquer escrita no Blogger.
4. Completar coleta e curadoria de pesquisa externa e AdSense com proveniência, consentimento e estado de evidência.
5. Validar Layout e Android em dispositivo real; não declarar Android pronto sem MediaProjection e teste no Galaxy A10.
6. Preparar relatório de release e solicitar confirmação específica antes de merge, migração no Neon principal ou deploy.

## Proteções preservadas
Neon principal sem alteração; Blogger sem escrita; PR sem merge; Render sem deploy; Cloudflare Worker sem deploy. Autorização geral para continuar desenvolvimento/testes não é tratada como autorização para essas operações de produção.


## Atualização — dez rodadas seguintes (2027-01-01)

### Companion: correções concretas no empacotamento
- O build nativo macOS concluiu e gerou o artefato `layout-camera-companion-macOS` (8.9 MB).
- Linux compilou o binário Rust, mas o bundle RPM falhou porque o nome de pacote derivado de `productName` continha caracteres acentuados.
- Windows compilou o binário EXE, mas o bundle MSI falhou porque faltava o ícone ICO.
- Correção aplicada: `productName` agora usa nome ASCII portátil, preservando o nome localizado da janela/interface; configuração de bundle agora lista ícones PNG/ICNS/ICO; CI gera formatos nativos com `npx tauri icon src-tauri/icons/icon.png` antes de empacotar.
- CI foi ampliado para executar também em push na branch `integration/layout-camera-foundation`, além de pull requests.
- Commit de correção mais recente: `83bc823937eaf8f2b53ce3a3e3c0cf49900c5b01`.
- Nova execução do Companion: #53198206985; Linux, Windows e macOS estavam em execução no último polling. Integração PostgreSQL #53198206959 também estava em execução.
- A geração dos artefatos Linux/Windows ainda precisa terminar com sucesso. O artefato macOS da execução anterior existe, mas foi produzido antes das correções de nome/ícone e deve ser substituído pelo pacote da nova execução.

### Auditoria OAuth/MCP
- Testes existentes cobrem middleware bearer/resource, rejeição de token inválido, redirect URI exata, autenticação de sessão e CSRF no consentimento, seleção do Blogger pertencente ao usuário, PKCE S256, armazenamento de hashes e revogação da família de tokens.
- Foram localizados 21 registros de ferramentas MCP. A revisão identificou chamadas explícitas de escopo para catálogo, sync, layout, monetização, desempenho e pesquisa externa; operações administrativas exigem também allowlist de administradores.
- Isso é evidência de implementação e testes automatizados, não comprovação de uma sessão real autorizada no ChatGPT e no Claude. Essa validação exige ambiente habilitado, credenciais OAuth e consentimento do proprietário do Blogger.
- Nenhuma chamada de publicação/edição de conteúdo Blogger foi realizada.

### Estado seguro
- Nenhuma migração aplicada ao Neon principal.
- Nenhum merge ou deploy de produção.
- Nenhuma alteração de conteúdo no Blogger.
- Próxima validação: aguardar #53198206985 e inspecionar artefatos de cada sistema operacional; corrigir qualquer erro restante antes de declarar Companion empacotado.


## Atualização complementar — nova rodada de CI e limite funcional do agente

- Commit atual do PR #275: `67166b080637b43fc949c5bc052c7ffb673fda18`.
- Correção adicional do CI: o CLI Tauri e a geração dos ícones agora são executados antes de `cargo test` e `cargo check`. A execução anterior falhou justamente porque o macro `generate_context!` exige `icons/32x32.png` antes mesmo do empacotamento; a geração tardia não atendia essa dependência.
- Nova execução do Companion: #53198910493. No último polling, Linux e Windows estavam em execução; macOS aguardava runner. Artefatos ainda não disponíveis.
- Testes gerais e restauração PostgreSQL do commit anterior passaram; o novo commit precisa repetir a validação.
- Revisão funcional: a política de comandos tem allowlist de `www.blogger.com`, caminhos Layout/Configurações, permissões separadas, pausa/parada, limites de rolagem/teclas e bloqueio de controles com sinais de mutação. O Companion consulta controle remoto e preserva estado ao pausar.
- Limite importante confirmado: o runtime determinístico de passo único existe, mas ainda não está conectado ao transporte MCP, ao navegador, ao executor nativo nem a um serviço autônomo. Portanto, o agente ainda não executa missões autonomamente. A especificação lista explicitamente essa integração como etapa futura.
- Android continua sem adaptador nativo MediaProjection e sem APK verificável; o deep link Android isolado não equivale a captura de tela.
- Nenhuma alteração no banco principal, Blogger, Render produção ou Cloudflare produção foi realizada.


## Atualização — rodada seguinte (2027-01-01)

### CI e artefatos
- A execução #53198910493 concluiu Linux com sucesso e gerou `layout-camera-companion-Linux` (25.4 MB). Windows e macOS ainda estavam executando os testes nativos no último polling; ainda não havia artefatos deles.
- Após o commit de documentação `ae4556cf16346448e36177e795ac0064ac17e40e`, nova execução #53199009183 foi iniciada. Linux e Windows chegaram à etapa de testes nativos; macOS aguardava runner. Nenhum artefato desta execução estava disponível no último polling.
- A validação geral e a restauração PostgreSQL do commit anterior `4ab5b019` passaram; a execução mais recente repetirá essas verificações.
- Não tratar o artefato Linux como instalador de lançamento até verificar conteúdo/formato, assinatura, hash e instalação real no sistema.

### Lacuna de produto descoberta
- A árvore completa da branch não contém extensão Chromium (nenhum `manifest.json`, service worker, script de conteúdo ou ZIP). A documentação da ponte local descrevia o lado da extensão, mas o componente não está presente nesta branch.
- Atualizei `docs/layout-companion-observation-bridge.md` para deixar a lacuna explícita e listar os passos de implementação/validação. A ponte nativa do Companion está presente, mas a conexão navegador→Companion não está pronta para uso real.
- A inspeção continua read-only; não há automação DOM de abrir/fechar Gadgets implementada nesta etapa.
- Android continua sem código nativo MediaProjection e sem APK assinado.

### Estado de segurança
- Sem migrations no Neon principal, sem merge/produção, sem deploy, sem escrita no Blogger.


## Rodada de implementação da extensão Chromium — atualização 2027-01-01

A extensão que faltava foi adicionada à branch em `apps/layout-camera/extension/`:
- Manifest V3, popup, service worker e content script.
- Injeção limitada a `https://www.blogger.com/blog/layout*`; permissão loopback opcional solicitada por clique.
- Pareamento via deep link, nonce, aprovação do ID exato na janela Companion e token de sessão.
- Inventário estrutural somente leitura, com tags permitidas, limite de 300 nós/96 KiB e rótulos limitados.
- Transporte para `127.0.0.1:43127`; nenhum endpoint de escrita do Blogger.
- Desconexão autenticada agora revoga a sessão no Companion antes de limpar `chrome.storage.session`.
- README de instalação de desenvolvimento e teste automatizado `apps/layout-camera/test/extension-bridge.test.js`.
- Novo workflow `.github/workflows/layout-camera-extension.yml` para validar e empacotar ZIP de teste com retenção de 14 dias.

Correções adicionais:
- A permissão local é solicitada no clique do popup, não no service worker.
- Removidos headers customizados que não estavam na allowlist CORS do Companion.
- O coletor filtra tags não permitidas antes de montar a observação.
- Testes de contrato foram ampliados para a rota de revogação.

**Atenção:** os arquivos foram adicionados por commits sequenciais; ainda aguardam execução CI do head mais recente e teste manual real. A extensão ainda não deve ser instalada como ferramenta operacional, nem a ponte considerada concluída. O pacote ZIP só será declarado disponível após o workflow de empacotamento gerar e confirmar o artefato.
