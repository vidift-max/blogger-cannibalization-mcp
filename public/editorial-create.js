(() => {
  const $ = id => document.getElementById(id);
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
    $('generate').disabled = true;
    $('packageStatus').textContent = 'Consultando artigos e páginas do catálogo…';
    $('briefPanel').hidden = true;
    try {
      const data = await api('/editorial/claude-package', {
        topic, contentType: $('contentType').value,
        blogId: $('blogSelect').value || undefined
      });
      const pkg = data.package;
      $('claudePrompt').value = pkg.prompt_for_claude;
      $('catalogSummary').textContent = data.catalog.documents + ' conteúdos analisados em ' + data.catalog.blogs + ' blogs conectados.';
      $('briefSummary').replaceChildren();
      const recommendation = document.createElement('p');
      recommendation.textContent = 'Blog recomendado: ' + (pkg.recommended_blog?.name || 'selecione após revisar o briefing');
      const related = document.createElement('p');
      related.textContent = 'Conteúdos relacionados encontrados: ' + pkg.related_documents.length;
      const conflicts = document.createElement('p');
      conflicts.textContent = 'Alertas de canibalização: ' + pkg.cannibalization_findings.length;
      $('briefSummary').append(recommendation, related, conflicts);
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
      $('validationStatus').textContent = 'Estrutura válida. O conteúdo ainda precisa de revisão e prévia; nada foi salvo ou publicado.';
      $('validationPreview').textContent = JSON.stringify(data.content, null, 2);
      $('validationPreview').hidden = false;
    } catch (error) {
      $('validationStatus').textContent = 'Resposta inválida ou insegura: ' + error.message;
    }
  });
  loadBlogs();
})();
