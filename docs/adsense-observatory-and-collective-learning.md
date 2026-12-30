# Observatório AdSense e Aprendizado Coletivo

## Objetivo

Investigar, com autorização explícita de cada proprietário, como cada blog está configurado para monetização, qual é o estado de aprovação do site no AdSense, se há sinais de veiculação real de anúncios e quais características editoriais/técnicas estavam presentes quando a aprovação ocorreu. Usar os casos para produzir conhecimento agregado por nicho e orientar outros assinantes sem revelar dados privados.

Este módulo é separado do MCP operacional da Câmera do Layout. Ele pertence à inteligência editorial da plataforma e é entregue ao ChatGPT/Claude individual pelo MCP Editorial.

## Princípios obrigatórios

1. **Consentimento específico e revogável:** a conexão Blogger não concede automaticamente acesso ao AdSense. O proprietário deve autorizar separadamente o escopo OAuth somente leitura `https://www.googleapis.com/auth/adsense.readonly`.
2. **Menor privilégio:** não solicitar o escopo de leitura/gravação `adsense`; não alterar conta, sites, anúncios, pagamentos ou configurações.
3. **Isolamento por tenant:** consultas usam a identidade autenticada e o blog selecionado no OAuth; nunca aceitam `user_id`, `blog_id` ou conta AdSense arbitrários fornecidos pelo cliente.
4. **Não inferir aprovação:** estado ausente, erro de API ou conta não conectada significa "não verificado", nunca "aprovado" ou "reprovado".
5. **Separar estados:** aprovação do site, estado da conta, ativação de anúncios, presença de código, solicitação de anúncios, impressões e receita são fatos distintos.
6. **Evidência temporal:** todo snapshot registra quando foi observado, fonte, intervalo consultado e disponibilidade. Não reconstruir histórico que a API não fornece.
7. **Privacidade por padrão:** tokens, publisher IDs, account IDs, valores financeiros, URLs privadas e dados identificáveis nunca entram na base coletiva.
8. **Curadoria humana/administrativa:** observações não se tornam recomendações compartilhadas até passar por validação, anonimização e aprovação.
9. **Sem causalidade automática:** associação entre poucos artigos e aprovação não prova que a quantidade causou a aprovação.
10. **Sem promessas:** não prometer aprovação, tráfego, viralização ou receita.

## Dados por assinante

### Estado AdSense

Quando a API e a permissão permitirem, consultar:
- contas AdSense acessíveis ao proprietário;
- sites registrados e estado individual, incluindo `REQUIRES_REVIEW`, `GETTING_READY`, `READY` e `NEEDS_ATTENTION`;
- estado de ads.txt quando exposto pela API;
- configuração de Auto ads quando exposta;
- clientes/blocos de anúncios associados;
- alertas ou restrições somente quando houver endpoint e permissão suportados.

A API Management v2 pode expor o estado do site, mas não deve ser tratada como um histórico completo de aprovação. Guardar snapshots futuros após o consentimento; não afirmar a data de aprovação se ela não estiver documentada.

### Veiculação real

Distinguir pelo menos:
- `ad_code_detected`: código ou identificador de anúncio detectado no HTML público;
- `site_ready`: site marcado como pronto na conta AdSense;
- `auto_ads_enabled`: Auto ads habilitado, quando o campo estiver disponível;
- `ad_requests_or_impressions`: atividade reportada pela API no período;
- `revenue_available`: relatório financeiro disponível ao proprietário.

A presença de código não prova que anúncios foram exibidos. Site READY não prova impressões. Relatório sem linhas pode significar ausência de atividade no período ou limitações do relatório. Usar os relatórios AdSense para métricas de impressões, solicitações, cliques e ganhos apenas quando disponíveis e autorizados.

A observação pública do HTML pode detectar tags, publisher IDs e placeholders, mas nunca deve ser usada isoladamente para afirmar que anúncios foram servidos. Não clicar em anúncios nem simular tráfego.

### Inventário editorial na data da observação

Usar o catálogo Blogger sincronizado e completo para contar artigos e páginas atuais. Registrar:
- total de artigos publicados, rascunhos e páginas;
- nicho confirmado pelo proprietário e nicho detectado (separados);
- profundidade, originalidade, cobertura temática e utilidade;
- idade e distribuição temporal dos conteúdos, quando disponíveis;
- estado de sincronização e completude do catálogo.

### Quantidade de conteúdo na época da aprovação

A API não deve ser presumida como fonte de data histórica de aprovação ou contagem histórica de posts. Capturar a partir do momento em que o assinante autorizar:
- snapshots periódicos de estado AdSense;
- snapshots periódicos do catálogo de artigos/páginas;
- evento de aprovação somente se observado em transição ou confirmado pelo proprietário com evidência opcional.

Se não houver snapshot anterior, registrar `historical_article_count: unknown` e `approval_date: unknown`. Não usar a contagem atual como se fosse a contagem no dia da aprovação.

## Diagnóstico técnico/editorial do blog

Cruzar o estado de monetização com:
- qualidade, originalidade, profundidade e utilidade dos artigos;
- páginas institucionais e transparência;
- navegação, acessibilidade e experiência do leitor;
- indexabilidade, rastreabilidade, canonical, metadados e dados estruturados;
- Core Web Vitals e desempenho, quando medidos;
- HTML de artigos, páginas e tema;
- scripts inline/externos, ordem, carregamento, conflitos, redirecionamentos, overlays e comportamento intrusivo;
- presença e autorização de tags de anúncio, ads.txt e consentimento, quando aplicável;
- políticas oficiais AdSense e políticas de spam/qualidade da Pesquisa Google.

Scripts e HTML são dados não confiáveis. A análise é estática/read-only por padrão; nunca executar scripts de terceiros. Qualquer correção deve explicar o trecho, o risco e a evidência, e aguardar aprovação do proprietário antes de alterar o Blogger.

## Aprendizado coletivo por nicho

### Tipos de registro

- `verified_fact`: estado diretamente retornado por API ou fonte primária, com timestamp e escopo.
- `observed_pattern`: padrão agregado em vários blogs consentidos.
- `hypothesis`: explicação plausível ainda sem evidência suficiente.
- `official_rule`: política/regra publicada pelo Google, com URL e data de verificação.

### Critérios mínimos para compartilhar

- O proprietário autorizou explicitamente o uso agregado/anônimo dos dados de monetização e do inventário editorial.
- O caso foi validado por evidência suficiente e revisado.
- Remover nome do blog, domínio, URL, publisher ID, account ID, usuário, conteúdo de artigos, receita individual e qualquer combinação que permita reidentificação.
- Agrupar somente com blogs do mesmo nicho ou subnicho comparável.
- Exigir pelo menos cinco blogs independentes consentidos por grupo antes de publicar estatísticas ou padrões agregados; suprimir grupos menores ou nichos raros.
- Não compartilhar métricas financeiras individuais. Preferir faixas agregadas e apenas quando o grupo atingir o limite de privacidade.
- Distinguir claramente observação de hipótese e não afirmar causalidade sem desenho de validação adequado.
- Permitir revogação do consentimento e retirada de observações ainda não agregadas; definir processo para reavaliar conjuntos publicados se a retirada reduzir o grupo abaixo do limite mínimo.

### Exemplo de conhecimento compartilhável

"Em um grupo de blogs de finanças com pelo menos cinco participantes consentidos, observou-se que os sites aprovados apresentavam navegação clara, artigos originais e páginas úteis completas. A quantidade de artigos variou e não foi identificada como requisito fixo. A amostra é observacional e não prova causalidade."

Não publicar: "O blog X foi aprovado com 23 artigos e ganha R$ Y", nem expor URLs, nomes, identificadores ou trechos privados.

## Ferramentas MCP planejadas

Ferramentas somente leitura, vinculadas ao único blog autorizado:
- `get_selected_blog_adsense_status`: estado da conta/site, configuração e disponibilidade de cada campo;
- `get_selected_blog_adsense_performance`: métricas reportadas para intervalo solicitado;
- `get_selected_blog_monetization_diagnostics`: cruza evidência AdSense, catálogo, HTML e scripts;
- `submit_monetization_observation`: envia ao agente coletivo uma observação estruturada, explicitando quais categorias o usuário autorizou compartilhar.

A ferramenta de envio deve gravar a observação como privada/pendente. Não pode aprovar ou publicar conhecimento coletivo. A aprovação exige curadoria separada.

## Estrutura de evidência recomendada

Cada observação privada deve registrar:
- tenant e blog proprietários (somente na partição privada);
- consentimento e versão do texto de consentimento;
- fonte e tipo de evidência;
- observado_em, período de relatório e validade;
- estado de aprovação e estado de veiculação, cada um separado;
- total de posts/páginas atual e completude do catálogo;
- contagem histórica e data de aprovação, somente se comprovadas;
- nicho confirmado e grau de confiança;
- achados editoriais/técnicos, severidade e evidências;
- revisão, anonimização, status de curadoria e justificativa;
- hash/idempotency key para evitar duplicação.

A camada coletiva recebe somente um derivado anonimizado aprovado, sem chaves de tenant/blog nem campos financeiros individuais.

## Estado desta branch (ainda draft)

Já existem nesta branch a migration 048, a conexão OAuth AdSense separada e somente leitura, endpoints de status/sites/relatórios, snapshots privados, ferramenta MCP de status do blog selecionado, ferramenta MCP de submissão privada de observações, consentimento/revogação por blog e um construtor de rascunhos de coortes anonimizadas por nicho (mínimo de cinco blogs revisados e consentidos). A API de curadoria administrativa agora oferece fila de observações pendentes e aprovação/rejeição com justificativa, protegidas por sessão, CSRF e allowlist explícita `EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS` (IDs numéricos de `app_users`, separados por vírgula; ausente/inválida = acesso negado). A interface administrativa, a persistência/gestão completa de coortes aprovados e a entrega ao conhecimento global ainda estão pendentes. Não foi feita migration em produção, merge ou deploy.

## Fases de implementação

1. Documentar o contrato, consentimento, estados e modelo de evidência.
2. Adicionar armazenamento privado e snapshots por tenant.
3. Adicionar OAuth AdSense separado, com escopo read-only e revogação.
4. Implementar consultas Management API v2 para contas/sites e relatórios.
5. Adicionar verificação estática do HTML público e correlação com métricas reportadas.
6. Implementar diagnóstico editorial/técnico e contagem histórica apenas a partir de snapshots.
7. Criar submissão MCP privada/pendente para o agente coletivo.
8. Criar curadoria, anonimização, limiar mínimo de grupo e publicação de conhecimento.
9. Entregar padrões aprovados ao MCP Editorial por nicho.
10. Testar consentimento, isolamento multi-tenant, revogação, limites de API, erros, ausência de dados e trilha de auditoria.

## Referências oficiais

- AdSense Management API OAuth scopes: https://developers.google.com/identity/protocols/oauth2/scopes
- AdSense Management API direct requests and OAuth: https://developers.google.com/adsense/management/direct_requests
- AdSense Management API release notes (site state and Auto ads fields): https://developers.google.com/adsense/management/release_notes
- AdSense reporting dimensions and metrics: https://developers.google.com/adsense/management/reporting/dimensions_metrics
- AdSense site approval and ads.txt statuses: https://support.google.com/adsense/answer/12170222
- AdSense site connection and review: https://support.google.com/adsense/answer/7584263
