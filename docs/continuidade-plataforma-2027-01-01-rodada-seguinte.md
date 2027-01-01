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
