# Agente de Entrega de Inteligência Editorial

## Objetivo

A plataforma é a fonte central do conhecimento editorial. O agente não pede que o ChatGPT reaprenda ou pesquise do zero tudo o que já está organizado. Ele entrega, por meio do MCP autenticado, o pacote de conhecimento aprovado e adequado ao nicho e ao Blogger autorizado.

O ChatGPT e o Claude usam esse pacote na criação e revisão de artigos/páginas. O agente não publica nem modifica o Blogger.

## Responsabilidades

1. Selecionar somente conhecimento da base da plataforma com status `approved` e visibilidade `shared_anonymized`.
2. Filtrar por nicho, finalidade e modo de criação.
3. Preservar a classificação da evidência:
   - `official_rule`: regra oficial com URL HTTPS e data de verificação;
   - `best_practice`: orientação oficial ou boa prática técnica/editorial;
   - `observed_pattern`: padrão observado em dados agregados e anonimizados;
   - `hypothesis`: hipótese que ainda precisa de validação.
4. Entregar o pacote ao cliente MCP autorizado, sem aceitar um `blog_id` arbitrário.
5. Registrar somente metadados mínimos da entrega, sem salvar prompt, conteúdo editorial, tokens ou código do usuário.

## Modos na criação

A tela de criação de artigos e páginas oferece duas escolhas exclusivas por criação:

- **Inteligência normal (`standard`)**: planejamento editorial, SEO, prevenção de canibalização e verificações básicas de conformidade. Não adiciona novos scripts especiais por iniciativa própria.
- **Inteligência superior (`advanced`)**: inclui análise aprofundada de AdSense/monetização, experiência do leitor, desempenho e possíveis recursos interativos, incluindo JavaScript quando houver benefício real.

Os dois modos continuam sujeitos às verificações básicas de segurança e às políticas aplicáveis. O modo avançado não concede autorização para publicar, alterar artigos existentes, editar tema ou modificar configurações.

## Gate de inventário para JavaScript e recursos existentes

Antes de permitir recomendação de inserção/substituição de JavaScript, o serviço exige simultaneamente:

- sincronização completa e catálogo atualizado de artigos e páginas;
- HTML disponível para todos os documentos do catálogo;
- XML completo do tema, descriptografado com sucesso;
- inventário dos scripts existentes no tema e em todos os artigos/páginas.

O inventário é somente de leitura. Ele conta scripts inline e externos, registra hosts externos sem query strings, identifica GIFs e iframes e sinaliza atributos de evento e URLs `javascript:`. Não executa scripts, não baixa dependências externas e não devolve o código dos scripts existentes.

Se qualquer fonte estiver ausente, desatualizada ou incompleta, o sistema bloqueia a recomendação de inserção de JavaScript e explica a evidência que falta. Não assume que ausência de dados significa ausência de scripts.

## Reutilização de JavaScript

Um padrão técnico pode ser transmitido como conhecimento. Código-fonte só pode ser incluído no pacote quando:

- a reutilização está explicitamente autorizada;
- a licença é original, permissiva ou há autorização expressa;
- revisão de código, segurança, desempenho e licença estão todas aprovadas;
- o código passa pelas verificações de bloqueio de construções perigosas e limites de tamanho.

Se essas condições não forem atendidas, o agente transmite somente a descrição da finalidade e da arquitetura, sem copiar o código. A plataforma não deve copiar scripts pagos ou privados de um assinante para outro.

## AdSense e monetização

A base inicial contém orientações oficiais verificadas do Google sobre:
- conteúdo original/relevante e navegação clara;
- comportamento do site e navegação enganosa;
- orientações de qualidade para sites reprovados;
- abuso de conteúdo em escala na Pesquisa;
- conteúdo people-first.

A base diferencia políticas de boas práticas e não promete aprovação, tráfego ou receita. A contagem de artigos não é convertida em um requisito universal.

**A integração de leitura com a AdSense Management API v2 está implementada nesta branch, mas ainda não foi ativada em produção.** A autorização Google usa exclusivamente o escopo `https://www.googleapis.com/auth/adsense.readonly`, separado da autorização Blogger. A consulta de sites é limitada ao domínio do Blogger selecionado e exige consentimento privado de assistência AdSense para esse blog. Relatórios de até 30 dias podem registrar estado do site, solicitações, impressões, cliques e ganhos estimados como observações privadas do próprio usuário. Código de anúncio detectado, estado READY, solicitações e impressões são sinais distintos; nenhum deles deve ser confundido com outro nem usado para inferir aprovação histórica.

O compartilhamento para aprendizagem coletiva exige um segundo consentimento independente, revisão administrativa por allowlist explícita, anonimização e pelo menos cinco blogs distintos. Observações individuais não são entregues ao MCP editorial. A revogação remove a observação da coorte e provoca reavaliação do agregado. A aprovação final de uma coorte é uma etapa administrativa separada; os dados agregados são observacionais e não demonstram causalidade nem um número universal de artigos para aprovação.

## Privacidade e isolamento

- Conhecimento coletivo só é distribuído se estiver aprovado e anonimizado.
- Registros privados, pendentes ou ligados a um usuário/blog não entram no pacote compartilhado.
- O token MCP continua limitado ao usuário e ao único Blogger autorizado no OAuth.
- A base compartilhada não contém texto de artigos privados, URLs privadas ou credenciais de assinantes.
- A conexão é revogável individualmente.

## Integrações permitidas inicialmente

O cadastro OAuth dinâmico aceita somente os hosts e caminhos de callback atualmente previstos para ChatGPT e Claude:
- ChatGPT: `chatgpt.com/connector_platform_oauth_redirect` ou `chatgpt.com/connector/oauth/{callback_id}`;
- Claude: `claude.ai/api/mcp/auth_callback`.

A lista é fechada. Outros provedores não recebem acesso até avaliação e autorização administrativa. A allowlist de callback é uma barreira de origem, não substitui futura validação de identidade do cliente no transporte.

## Estado nesta PR

Implementado no código desta PR:
- motor de entrega `standard/advanced`;
- tabela de conhecimento e log mínimo de entregas (migration 047, ainda não aplicada);
- pacote inicial de fontes oficiais Google;
- ferramenta MCP `get_selected_blog_intelligence`;
- inventário read-only de scripts e mídia animada;
- bloqueio de JavaScript quando o inventário está incompleto;
- caixas de modo na tela de criação e propagação do modo aos prompts ChatGPT/Claude;
- allowlist fechada de callbacks ChatGPT/Claude;
- testes unitários adicionados.

Ainda pendente:
- executar CI e corrigir eventuais falhas;
- aplicar migration somente após aprovação e plano específico;
- integração de leitura AdSense API;
- painel/processo administrativo para cadastrar, revisar, aprovar, atualizar e aposentar conhecimento;
- coleta e validação de padrões observados de vários blogs com consentimento e anonimização;
- testes reais de OAuth com ChatGPT e Claude;
- validar a tela de criação no navegador e em celular/tablet;
- revisão independente de segurança.

A PR permanece draft e não autoriza merge, deploy ou alteração no Blogger.
