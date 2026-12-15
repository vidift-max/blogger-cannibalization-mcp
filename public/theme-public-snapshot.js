(() => {
  const button = document.getElementById('capturePublicBlogHtml');
  const status = document.getElementById('publicHtmlSnapshotStatus');
  const details = document.getElementById('publicHtmlSnapshotDetails');
  const output = document.getElementById('publicHtmlSnapshotSource');
  const meta = document.getElementById('publicHtmlSnapshotMeta');
  if (!button || !status || !output || !meta) return;
  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Capturando a página inicial pública do blog selecionado…';
    details.hidden = true;
    output.textContent = '';
    try {
      const response = await fetch('/api/integrations/blogger/public-html-snapshot', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json' }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'snapshot_unavailable');
      if (data.isThemeXml !== false || data.kind !== 'public-rendered-html-snapshot' || typeof data.html !== 'string') {
        throw new Error('snapshot_response_invalid');
      }
      output.textContent = data.html;
      meta.textContent = [
        'Blog: ' + String(data.blog?.name || 'selecionado'),
        'Endereço final: ' + String(data.finalUrl || ''),
        'Tamanho: ' + String(data.bytes || 0) + ' bytes',
        'SHA-256: ' + String(data.sha256 || '')
      ].join('\n');
      details.hidden = false;
      status.textContent = 'Captura concluída. O HTML foi obtido somente para leitura e não foi salvo nem enviado ao Blogger.';
    } catch (error) {
      const messages = {
        selected_blog_required: 'Selecione primeiro um blog na plataforma.',
        blogger_readonly_scope_required: 'Conecte o Blogger com a permissão de leitura.',
        selected_blog_url_missing: 'O endereço público do blog não está cadastrado.',
        blog_host_not_public: 'O endereço não pôde ser validado como um servidor público seguro.',
        blog_dns_resolution_failed: 'Não foi possível validar o endereço público do blog no DNS.',
        blog_snapshot_rate_limited: 'Você atingiu o limite de três capturas por minuto. Aguarde um pouco e tente novamente.',
        blog_response_not_html: 'O endereço não respondeu com uma página HTML pública.',
        blog_html_too_large: 'A página excede o limite seguro de captura.',
        blog_html_too_large_or_empty: 'A página veio vazia ou excedeu o limite seguro.',
        blog_fetch_timeout: 'O blog demorou demais para responder.',
        blog_redirect_limit: 'O blog excedeu o limite de redirecionamentos.',
        blog_response_unavailable: 'Não foi possível obter a página pública do blog.'
      };
      status.textContent = messages[error.message] || 'Não foi possível capturar o HTML: ' + String(error.message || 'erro desconhecido');
    } finally {
      button.disabled = false;
    }
  });
})();
