(() => {
  const $ = id => document.getElementById(id);
  let validatedContent = null;
  const csrf = () => {
    const match = document.cookie.match(/(?:^|; )csrf=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : '';
  };
  async function api(path, body) {
    const response = await fetch('/api' + path, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf() },
      body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível concluir a operação.');
    return data;
  }
  async function loadBlogs() {
    try {
      const response = await fetch('/api/blogs', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json();
      const select = $('blogSelect');
      for (const blog of data.blogs || []) {
        const option = document.createElement('option');
        option.value = blog.id;
        option.textContent = blog.name || blog.url || 'Blog ' + blog.id;
        select.appendChild(option);
      }
    } catch { $('packageStatus').textContent = 'Não foi possível carregar os blogs. Atualize a página e tente novamente.'; }
  }
  $('generate').addEventListener('click', async () => {
    const topic = $('topic').value.trim();
    if (!topic) { $('packageStatus').textContent = 'Informe o assunto antes de continuar.'; return; }
    let sources = [];
    try {
      const rawSources = $('researchSources').value.trim();
      sources = rawSources ? JSON.parse(rawSources) : [];
      if (!Array.isArray(sources)) throw new Error('O campo de fontes precisa conter uma lista JSON.');
    } catch (error) {
      $('packageStatus').textContent = 'Fontes em formato inválido: ' + error.message;
      return;
    }
    $('generate').disabled = true;
    $('packageStatus').textContent = 'Consultando artigos e páginas do catálogo…';
    $('briefPanel').hidden = true;
    try {
      const data = await api('/editorial/claude-package', {
        topic, contentType: $('contentType').value,
        blogId: $('blogSelect').value || undefined,
        sources
      });
      const pkg = data.package;
      $('claudePrompt').value = pkg.prompt_for_claude;
      $('catalogSummary').textContent = data.catalog.documents + ' conteúdos analisados em ' + data.catalog.blogs + ' blogs conectados. Fontes externas incluídas: ' + pkg.external_sources.length + '. Blogs que precisam de sincronização: ' + data.catalog.blogs_needing_sync + '.';
      $('briefSummary').replaceChildren();
      const recommendation = document.createElement('p');
      recommendation.textContent = 'Blog recomendado: ' + (pkg.recommended_blog?.name || 'selecione após revisar o briefing');
      const related = document.createElement('p');
      related.textContent = 'Conteúdos relacionados encontrados: ' + pkg.related_documents.length;
      const conflicts = document.createElement('p');
      conflicts.textContent = 'Alertas de canibalização: ' + pkg.cannibalization_findings.length;
      const sync = document.createElement('p');
      sync.textContent = 'Sincronização: ' + data.catalog.sync.map(blog => blog.name + ' — ' + (blog.fresh ? 'atualizado' : 'precisa sincronizar')).join(' | ');
      const sourceSummary = document.createElement('p');
      sourceSummary.textContent = 'Fontes externas: ' + (pkg.external_sources.length ? pkg.external_sources.map(source => source.publisher + ': ' + source.title).join(' | ') : 'nenhuma fonte fornecida; a redação deverá sinalizar fatos que exigem pesquisa');
      $('briefSummary').append(recommendation, related, conflicts, sync, sourceSummary);
      $('briefPanel').hidden = false;
      $('packageStatus').textContent = data.editorial_warning;
    } catch (error) {
      $('packageStatus').textContent = error.message;
    } finally { $('generate').disabled = false; }
  });
  $('copyPrompt').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('claudePrompt').value);
      $('packageStatus').textContent = 'Briefing copiado. Cole somente esse texto na conversa com Claude.';
    } catch {
      $('claudePrompt').focus(); $('claudePrompt').select();
      $('packageStatus').textContent = 'Selecione o texto e use Copiar no menu do tablet.';
    }
  });
  $('validateResponse').addEventListener('click', async () => {
    $('validationStatus').textContent = 'Validando…';
    $('validationPreview').hidden = true;
    try {
      const data = await api('/editorial/validate-claude-response', { response: $('claudeResponse').value });
      validatedContent = data.content;
      $('validationStatus').textContent = 'Estrutura válida. Confira a prévia mobile e desktop. Nada foi salvo ou enviado ao Blogger.';
      $('validationPreview').textContent = JSON.stringify(data.content, null, 2);
      $('validationPreview').hidden = false;
      const preview = data.preview;
      const previewCss = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src \'none\'; font-src \'none\'; connect-src \'none\'; form-action \'none\'; base-uri \'none\'; object-src \'none\'; frame-src \'none\'"><title>Prévia</title><style>body{font:17px/1.75 system-ui,sans-serif;color:#202939;margin:0;padding:24px;max-width:780px;margin-inline:auto}h1,h2,h3{line-height:1.25;color:#101828}h1{font-size:2rem}h2{font-size:1.5rem;margin-top:2rem}p{margin:1rem 0}a{color:#175cd3;text-decoration:underline}table{border-collapse:collapse;max-width:100%;display:block;overflow:auto}th,td{border:1px solid #d0d5dd;padding:8px}blockquote{border-left:4px solid #98a2b3;margin:1rem 0;padding:.5rem 1rem;color:#475467}li{margin:.4rem 0}</style></head><body>' + preview.renderedHtml + '</body></html>';
      $('editorialPreview').srcdoc = previewCss;
      $('previewPanel').hidden = false;
      $('draftSaveStatus').textContent = 'Selecione o blog de destino e salve quando estiver satisfeito com a prévia.';
    } catch (error) {
      $('validationStatus').textContent = 'Resposta inválida ou insegura: ' + error.message;
    }
  });

  $('previewMobile').addEventListener('click', () => {
    $('editorialPreview').style.width = '390px';
    $('editorialPreview').style.maxWidth = '100%';
    $('editorialPreview').style.marginInline = 'auto';
  });
  $('previewDesktop').addEventListener('click', () => {
    $('editorialPreview').style.width = '100%';
    $('editorialPreview').style.maxWidth = '100%';
    $('editorialPreview').style.marginInline = '0';
  });
  async function loadEditorialDrafts() {
    const list = $('editorialDraftList');
    list.textContent = 'Carregando rascunhos…';
    try {
      const response = await fetch('/api/editorial/drafts', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível carregar a biblioteca.');
      list.replaceChildren();
      if (!data.drafts?.length) { list.textContent = 'Nenhum rascunho salvo ainda.'; return; }
      for (const draft of data.drafts) {
        const item = document.createElement('div');
        item.className = 'draft-list-item';
        const label = document.createElement('span');
        label.textContent = draft.title + ' — ' + draft.blog_name + ' — ' + (draft.content_type === 'page' ? 'Página' : 'Artigo');
        const open = document.createElement('button');
        open.type = 'button'; open.className = 'secondary-button'; open.textContent = 'Abrir';
        open.addEventListener('click', async () => {
          try {
            const detailResponse = await fetch('/api/editorial/drafts/' + encodeURIComponent(draft.id), { credentials: 'same-origin', cache: 'no-store' });
            const detail = await detailResponse.json().catch(() => ({}));
            if (!detailResponse.ok) throw new Error(detail.message || detail.error || 'Falha ao abrir rascunho.');
            $('contentType').value = detail.draft.content_type;
            $('blogSelect').value = detail.draft.blog_id;
            $('claudeResponse').value = JSON.stringify(detail.draft.content_json, null, 2);
            $('validationStatus').textContent = 'Rascunho carregado. Valide novamente para gerar a prévia.';
            $('previewPanel').hidden = true;
            validatedContent = null;
            window.scrollTo({ top: $('claudeResponse').getBoundingClientRect().top + window.scrollY - 20, behavior: 'smooth' });
          } catch (error) { $('draftSaveStatus').textContent = error.message; }
        });
        item.append(label, open); list.append(item);
      }
    } catch (error) { list.textContent = error.message; }
  }
  $('saveEditorialDraft').addEventListener('click', async () => {
    if (!validatedContent) { $('draftSaveStatus').textContent = 'Valide a resposta do Claude antes de salvar.'; return; }
    const blogId = $('blogSelect').value;
    if (!blogId) { $('draftSaveStatus').textContent = 'Selecione o blog de destino antes de salvar.'; return; }
    $('saveEditorialDraft').disabled = true;
    $('draftSaveStatus').textContent = 'Salvando rascunho privado…';
    try {
      const data = await api('/editorial/drafts', { blogId, content: validatedContent });
      $('draftSaveStatus').textContent = 'Rascunho #' + data.draft.id + ' salvo com segurança no Blogger SEO Intelligence. Nada foi enviado ao Blogger.';
      await loadEditorialDrafts();
    } catch (error) { $('draftSaveStatus').textContent = error.message; }
    finally { $('saveEditorialDraft').disabled = false; }
  });
  $('refreshEditorialDrafts').addEventListener('click', loadEditorialDrafts);

  const requestedType = new URLSearchParams(window.location.search).get('type');
  if (['article', 'page'].includes(requestedType)) $('contentType').value = requestedType;
  loadBlogs();
  loadEditorialDrafts();
})();
