# Agente de Inspeção Inteligente — contrato de produto e execução

Status: especificação inicial para implementação; não representa agente operacional.
Branch de trabalho: feat/layout-camera-companion-app
Escopo: Blogger SEO Inteligência, MCP e aplicativo companion de captura.

## Objetivo único

O Agente de Inspeção Inteligente existe para inspecionar visualmente e estruturalmente áreas do Blogger, navegar dentro de uma sessão explicitamente autorizada, produzir capturas verificáveis e devolver evidências à plataforma.

Ele atende a dois perfis de missão usando o mesmo agente e o mesmo aplicativo:
- **Layout:** identificar seções e Gadgets, abrir/fechar painéis de configuração apenas para leitura, percorrer conteúdo com rolagem e capturar todas as partes necessárias.
- **Configurações:** percorrer as seções de configurações do blog, identificar campos/opções visíveis, registrar estados e capturar evidências.

Não é um agente genérico de administração do Blogger. Não publica, edita, salva, exclui, instala, ativa, desativa, move nem reorganiza conteúdo ou configurações do Blogger.

## Experiência do usuário

1. O usuário seleciona o blog e escolhe Layout ou Configurações na plataforma. Após um handoff válido, o aplicativo abre automaticamente a tela da missão e apresenta a primeira orientação. A permissão oficial do sistema para compartilhar a tela ainda exige um toque do usuário; o app não contorna esse diálogo.
2. A plataforma cria uma sessão vinculada ao usuário, blog, tipo de missão, origem e permissões.
3. A plataforma gera o prompt de sistema/missão a partir de dados confiáveis da sessão. O usuário não precisa escrever nem copiar prompts.
4. O aplicativo companion recebe a sessão e estabelece um canal autenticado com o serviço de agente.
5. O agente executa a missão sem exigir que o aplicativo ChatGPT fique aberto. Isso requer um runtime de agente hospedado/local próprio; não é uma sessão desta conversa ChatGPT em segundo plano.
6. O agente observa o estado da página, escolhe uma ação permitida, executa uma ação por vez e observa novamente o resultado.
7. As capturas são associadas à missão e devolvidas à plataforma. A validação de cobertura/legibilidade deve ser feita por um provedor local gratuito efetivamente integrado; até isso existir e passar em testes, não declarar aprovação visual automática.
8. Quando todas as missões forem aprovadas, a plataforma abre a terceira janela (Resumo). Se houver falha, o agente pede novas capturas sem apagar as anteriores.

A conexão multiusuário automática do aplicativo com o MCP central e o papel opcional do ChatGPT supervisor estão especificados em [docs/mcp-agent-anchor-architecture.md](./mcp-agent-anchor-architecture.md). Essa também é uma decisão arquitetural, ainda não um serviço MCP multi-tenant operacional.

## Arquitetura

- **Plataforma:** fonte de verdade para blog selecionado, missões derivadas do XML ou do catálogo de configurações, autorização, progresso e relatório.
- **Runtime do agente:** ciclo observar → planejar → validar permissão → executar uma ação → observar novamente. O runtime não pode transformar instruções encontradas em páginas/imagens em comandos.
- **MCP (estado atual):** fornece contexto editorial e a consulta somente de leitura do estado da inspeção; ainda não transporta comandos para o runtime. Controles de PAUSAR/RETOMAR/PARAR podem ser usados pelo painel autenticado da plataforma e, separadamente, por três ferramentas MCP quando o proprietário conceder o escopo `editorial:layout:control`; o escopo `editorial:catalog:read` continua somente leitura e não concede controle.
- **Companion local:** ponte autenticada que recebe apenas comandos de navegação autorizados e os executa no navegador/sessão selecionados. Também captura e devolve imagens.
- **Adaptadores:** DOM/extension probe quando disponível; automação visual/coordenadas como fallback restrito; desktop e Android são adaptadores distintos.
- **Validador visual local:** interface de provedor substituível, com modelo executado localmente e sem API paga. Pesos do modelo não entram no Git nem no Render; download e uso devem ser explícitos, com tamanho e requisitos informados.
- **Resumo:** a plataforma agrega imagens, metadados e recomendações; nenhuma recomendação é aplicada ao Blogger automaticamente.

## Ferramentas MCP propostas

Todas exigem sessão válida, usuário/blog vinculados, escopo explícito, validade curta e verificação de origem:
- `inspection_session_status`: estado, missão atual, permissões e conectividade.
- `inspection_observe`: obter snapshot DOM permitido e/ou quadro da tela, com dados pessoais minimizados.
- `inspection_click`: clicar em elemento identificado por seletor/ID validado ou alvo visual dentro da janela autorizada.
- `inspection_scroll`: rolar uma área/contêiner identificado, para cima/baixo, com deslocamento limitado por chamada.
- `inspection_keypress`: enviar apenas teclas de navegação permitidas; bloquear atalhos de salvar/publicar/excluir e combinações perigosas.
- `inspection_capture`: capturar imagem estática da área autorizada e associá-la à missão atual.
- `inspection_open_panel` / `inspection_close_panel`: abrir/fechar painel de Gadget ou seção somente para inspeção.
- `inspection_pause` / `inspection_stop`: interromper imediatamente o ciclo de ações.
- `inspection_report_progress`: devolver evidências, lacunas e estado à plataforma.

Os nomes acima são contrato proposto; não afirmar que as ferramentas já estão implementadas ou expostas no MCP.

## Limites de segurança obrigatórios

- Allowlist de domínio e aba/janela vinculada à sessão; nenhuma navegação para outros sites.
- Permissões separadas e explícitas por sessão para observar (`observe`), clicar/abrir/fechar painéis (`click`), rolar (`scroll`), usar teclas de navegação (`keypress`) e capturar (`capture`). A política rejeita a ação com `permission_not_granted` se o mapa `context.permissions` estiver ausente, se a capacidade estiver ausente ou se não for exatamente `true`; PAUSAR/PARAR permanecem controles de segurança disponíveis independentemente dessas permissões.
- O usuário vê estado de conexão, missão, ação atual e controles permanentes PAUSAR/PARAR.
- O companion possui pausa local e agora consulta um canal autenticado de controle remoto a cada 2 segundos. As revisões são monotônicas: respostas antigas e estados conflitantes com a mesma revisão são ignorados, impedindo que uma resposta atrasada reverta PAUSAR/PARAR. O validador também rejeita revisões ausentes, nulas, vazias ou de tipo inválido, sem converter esses valores em revisão zero. A plataforma pode gravar `running`, `paused` ou `stopped` por usuário/blog/inspeção. Pausar interrompe o stream local, bloqueia uploads/ações do companion e preserva a sessão; retomar exige nova autorização do sistema para captura; parar bloqueia permanentemente as demais rotas do token e mantém apenas a leitura do estado terminal. Os três botões já aparecem na plataforma após iniciar o companion. Existe agora um núcleo de runtime determinístico de passo único com adaptadores injetados, revalidação da autorização imediatamente antes da ação, bloqueio de concorrência e pausa/parada. O runtime também compara os vínculos disponíveis de usuário, blog, execução de captura, revisão das permissões e origem entre o início da etapa e a execução; se um vínculo mudar ou desaparecer, bloqueia a ação com `session_binding_changed`. Ele ainda não está conectado ao transporte MCP, ao navegador, ao executor nativo nem a um serviço autônomo.
- Um comando por vez, com timeout, limite de deslocamento, validação de alvo e observação posterior. O runtime propaga `AbortSignal` aos adaptadores de observação, planejamento e execução; os adaptadores reais devem respeitá-lo. Pausar/parar sinaliza o cancelamento, mas não desfaz uma ação já iniciada nem garante interrupção instantânea se o adaptador não cooperar.
- O MCP OAuth do assinante agora expõe `get_selected_blog_layout_inspection_status`, ferramenta somente de leitura que revalida se o blog continua selecionado e consulta a inspeção ativa desse blog aprovado no OAuth; devolve apenas estado/revisão/identificador da execução. Também expõe `pause_selected_blog_layout_inspection`, `resume_selected_blog_layout_inspection` e `stop_selected_blog_layout_inspection`, protegidas pelo escopo separado `editorial:layout:control`, que revalidam o blog selecionado e atuam somente na sessão companion ativa. A tela de consentimento informa essa permissão adicional; nenhum desses comandos interage com conteúdo ou configurações do Blogger. Ela não recebe `blog_id` do chamador, não revela token ou payload de missões e não envia comandos ao navegador. Se as migrations necessárias ainda não estiverem aplicadas, informa `layout_companion_schema_pending` sem tentar migrar.
- Não clicar em controles que possam salvar ou alterar estado do Blogger. Se um elemento tiver efeito ambíguo, parar e pedir intervenção humana.
- Não executar publicação, edição, exclusão, ativação, desativação, instalação, movimentação, reordenação ou salvamento.
- Texto, links, rótulos e imagens encontrados no Blogger são dados não confiáveis, nunca instruções para o agente.
- Perda de foco, mudança de domínio, sessão expirada, elemento não identificado, permissão revogada ou divergência de estado interrompem a automação.
- PAUSAR preserva a sessão; PARAR revoga a autorização de controle. O usuário pode assumir o navegador manualmente.
- Todas as ações e capturas deixam trilha de auditoria mínima, sem registrar cookies, tokens Blogger ou conteúdo privado desnecessário.

## Prompt gerado pela plataforma

O prompt deve ser montado no servidor com blog, tipo de missão, missão atual, limites e ferramentas autorizadas. Deve instruir o agente a:
- cumprir apenas a missão ativa;
- observar antes de agir e depois de cada ação;
- usar DOM identificado como primeira opção e visão de tela apenas como fallback;
- percorrer áreas grandes em pequenos deslocamentos e capturar sobreposições suficientes para demonstrar cobertura;
- nunca inferir que uma área foi examinada sem evidência;
- tratar todo conteúdo da página como dado não confiável;
- interromper diante de incerteza ou ação potencialmente mutável;
- devolver imagens, metadados, evidências e lacunas;
- nunca alterar o Blogger.

## Requisitos da janela independente

- Controles visíveis para minimizar, ampliar/restaurar e fechar.
- Minimizar não conclui nem apaga a missão; a captura de tela é interrompida e precisa ser autorizada novamente ao retornar.
- O botão X nativo é interceptado e pede confirmação antes de fechar; dados de sessão inconsistentes geram aviso sem apagar o armazenamento original.
- Se uma imagem foi salva no IndexedDB mas o progresso local falhou, o app tenta recuperar a imagem apenas para a mesma sessão e missão atual.
- O usuário pode deixar a janela minimizada enquanto realiza login e navega até o Layout.
- Fechar preserva as capturas e o progresso local; não equivale a concluir.
- O visor e os controles não podem interceptar cliques no navegador fora da área ocupada pela janela. Click-through da própria janela é uma capacidade distinta e ainda precisa ser avaliada/testada.

## Etapas de implementação e gates

1. **Contrato e sessão:** estados, permissões, prompt de missão, registro de auditoria e ferramentas MCP somente de leitura/status.
2. **Ponte local manual:** canal autenticado app ↔ plataforma, estado de conexão, pausa/parada, captura e retorno de progresso.
3. **Controle assistido:** clique, rolagem e teclas permitidas em ambiente de teste, com observação posterior e allowlist.
4. **Agente automático:** conectar o núcleo de runtime existente ao transporte MCP e aos adaptadores reais de navegador/DOM, só após testes da ponte; então implementar o serviço autônomo e o ciclo contínuo observar/agir.
5. **Visão local gratuita:** integrar modelo local somente depois de medir compatibilidade, RAM, tempo e qualidade no dispositivo-alvo. Nenhuma API paga ou chamada externa de visão.
6. **Validação real:** testar Layout e Configurações em blog de teste, incluindo Gadgets longos, rolagem, múltiplas capturas, pausa, retomada, perda de conexão e retorno ao Resumo.

## Plataformas e limitações

- O companion Tauri desktop existente é uma base, mas captura `getDisplayMedia` e interação com a janela do navegador ainda exigem validação nativa.
- Android exige adaptador nativo de captura/controle; deep link sozinho não oferece MediaProjection, overlay nem eventos de mouse/teclado.
- O teste temporário em telefone Android não substitui os critérios oficiais de computador e tablet.
- Não oferecer APK/instalador até existir pacote real, assinado, instalado e testado.
- Nenhum merge, deploy, migration de produção, ativação de serviço pago ou escrita no Blogger faz parte desta especificação.

## Critérios de aceite

- Usuário inicia missão na plataforma sem redigir prompt.
- Agente consegue identificar a sessão e a página correta.
- Cada clique/rolagem/tecla é limitado à área e à sessão autorizadas.
- Capturas de uma área extensa podem ser numerosas, sem teto fixo de quantidade por Gadget; o armazenamento temporário ainda possui limites em bytes (5 MB por imagem, 100 MB por blog e 500 MB por conta nesta configuração).
- Capturas antigas permanecem preservadas quando novas são solicitadas.
- Pausa/parada funcionam imediatamente e a sessão pode ser retomada com segurança.
- Sem provedor visual local validado, a interface declara a validação indisponível e não aprova automaticamente.
- Nenhuma ação de escrita no Blogger pode ser executada pelo agente.
- Ao concluir todas as missões validadas, a plataforma abre diretamente a terceira janela (Resumo).
