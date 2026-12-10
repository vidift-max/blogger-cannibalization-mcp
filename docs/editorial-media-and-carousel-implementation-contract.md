# Contrato de implementação — Hero upload e carrossel editorial

Este contrato orienta a implementação na branch de desenvolvimento. Não declara endpoints ou armazenamento como existentes.

## 1. Hero: fluxo e API planejados

### Estado de configuração
- O backend consulta a configuração R2 exclusivamente por variáveis de ambiente.
- Sem configuração válida, o endpoint de status informa `available: false`; a interface desabilita o seletor e explica que o armazenamento ainda não foi configurado.
- Nunca aceitar credenciais, endpoint R2 ou URL pública enviados pelo navegador.
- Nunca usar `r2.dev`, disco local do Render, URL `blob:` ou URL `data:` como destino persistente.

### Rotas planejadas
- `GET /api/editorial/media/status`: autenticado; retorna somente disponibilidade, limites e formatos aceitos. Não expõe conta, bucket, access key, secret, endpoint de assinatura ou detalhes internos.
- `POST /api/editorial/media/hero`: autenticado + CSRF; recebe multipart com um único arquivo e campos `blogId` e `alt`.
- A rota deve confirmar que `blogId` pertence a `req.user.id` antes de consumir o upload ou criar qualquer objeto.
- O upload deve ser limitado no parser multipart (5 MiB no máximo), com limite de uma parte de arquivo, limite de campos e rejeição de campos inesperados.
- Validar extensão apenas como informação auxiliar; decidir o MIME pelo conteúdo real. Aceitar somente JPEG, PNG e WebP. Rejeitar SVG, GIF, HTML, arquivos poliglotas conhecidos e formatos não reconhecidos.
- Exigir decodificação real da imagem no servidor, limites de largura/altura e de pixels totais, para reduzir risco de imagem truncada, decompression bomb e payload malformado. A validação não pode se limitar ao magic byte.
- Normalizar o nome do objeto no servidor com identificador aleatório; nunca incorporar caminho ou nome original fornecido pelo usuário.
- Criar chave opaca e segregada por usuário e Blogger. O vínculo persistido deve conter pelo menos user_id, blog_id, object_key, URL pública HTTPS validada, MIME detectado, bytes, largura, altura, ALT, checksum e timestamps.
- Aplicar limites por usuário e globais antes do PUT. A aplicação deve parar de aceitar novos uploads quando o limite interno for atingido; não depender de cobrança/limites externos do provedor.
- Fazer PUT apenas no backend, com credenciais secretas do servidor. Não devolver assinatura nem URL de upload ao navegador.
- Em falha de persistência após PUT, tentar remover o objeto órfão; se a remoção falhar, registrar o objeto para reconciliação sem expor dados sensíveis.
- Só retornar sucesso depois do PUT e do vínculo persistente concluídos. Não simular sucesso.
- Resposta deve conter assetId, URL HTTPS estável, ALT, dimensões e MIME; não retornar segredo nem caminho interno.

### Vínculo no rascunho
- Ao salvar/atualizar rascunho, validar assetId com a combinação exata de user_id + blog_id selecionado.
- Bloquear Hero de outro usuário ou de outro Blogger mesmo que o cliente envie um assetId válido.
- Guardar assetId e metadados essenciais no snapshot/versionamento do rascunho.
- A prévia deve usar a URL HTTPS persistida. A URL temporária local serve somente para pré-visualização antes do upload e nunca deve ser salva.

## 2. Interface Hero
- Seletor nativo de arquivo compatível com Android/tablet e desktop; aceitar câmera/galeria/arquivos quando o navegador oferecer.
- Mostrar nome, prévia, progresso, erro real, ALT editável e dimensões após validação.
- Permitir substituir/remover antes de salvar o rascunho.
- Desabilitar seleção quando status indisponível ou quota atingida.
- Não limpar o restante do formulário se o upload falhar.

## 3. Carrossel: contrato de escopo
- A busca recebe obrigatoriamente blogId e contentType; servidor confirma propriedade do blog pelo usuário autenticado.
- Buscar apenas documentos publicados do mesmo par user_id + blog_id, nunca consultar catálogo dos outros blogs da conta para essa operação.
- Candidatos devem ter URL HTTPS publicada e imagem HTTPS válida; descartar URL ausente, imagem ausente, URL do próprio conteúdo, duplicados e conteúdo não publicado.
- Classificar relevância complementar e risco de intenção concorrente; não ocultar decisões. Explicar por que cada card foi sugerido.
- A interface permite revisar, remover, reordenar e substituir. A seleção manual prevalece sobre a sugestão automática.
- Ao persistir o rascunho, revalidar cada candidato no servidor contra o mesmo user_id + blog_id. Não confiar em título, URL, imagem ou blogId enviados pelo browser.
- Se não houver candidatos suficientes, mostrar estado vazio e usar fallback estático acessível; nunca preencher com outro Blogger.

## 4. Testes obrigatórios antes de habilitar
- Upload sem configuração R2: indisponível, sem PUT e sem falso sucesso.
- Sessão ausente, CSRF ausente/inválido, blog inexistente e blog pertencente a outro usuário.
- Arquivo acima do limite, arquivo vazio, MIME forjado, SVG, arquivo truncado, imagem malformada e dimensões/pixels excessivos.
- Quota por usuário e quota global; concorrência no último espaço disponível.
- Erro R2, timeout, erro de banco após PUT, reconciliação de objeto órfão.
- Tentativa de salvar Hero de outro usuário ou de outro Blogger.
- Tentativa de injetar URLs externas, URL não HTTPS, `blob:`, `data:` ou chave de objeto fornecida pelo cliente.
- Carrossel com blog A selecionado: nenhum candidato de blog B pode aparecer, mesmo que ambos pertençam ao mesmo usuário.
- Candidato apagado/despublicado entre busca e salvamento; servidor deve rejeitar e pedir atualização.
- Duplicados, auto-link, imagem inválida, URL insegura e zero candidatos.
- Teste de uso no tablet Android e de regressão da prévia mobile/tablet/desktop.

## 5. Dependências e pontos de integração já identificados
- Aplicação Express inicia em `src/index.js`; parser JSON global atual é de 1 MiB.
- Router autenticado e CSRF ficam em `src/routes.js`; handlers editoriais usam `currentUser` e `requireCsrf`.
- `multer` já está presente nas dependências, mas não existe rota Hero integrada nesta branch.
- O adaptador opcional R2 está em `src/editorial-media-storage.js`; ele assina e envia objetos, mas não valida/decodifica imagem e não é chamado por uma rota.
- Rascunhos usam `editorial_drafts` e snapshots em `editorial_draft_versions`; a associação Hero ainda não existe no schema atual desta branch.
- A migração 022 de isolamento SaaS está em uma branch/PR separada e não deve ser presumida como aplicada ou presente nesta base. A migração de mídia deve ser criada sobre a base correta somente depois de reconciliar a cadeia de PRs; não aplicar em produção.
- O endpoint de pacote Claude já limita a análise ao blog selecionado com user_id + blog_id e consulta posts/pages desse mesmo blog. Preservar esse limite no carrossel.

## 6. Critério de conclusão
A funcionalidade só pode ser marcada como concluída depois de existir rota real, persistência, UI conectada, validação completa, testes automatizados e teste manual no tablet. Até lá, a interface deve mostrar explicitamente que upload/carrossel ainda não estão disponíveis.
