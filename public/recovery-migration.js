(() => {
  const card = document.getElementById('migrationCard');
  if (!card) return;

  async function checkRecoveryMigration() {
    try {
      const response = await fetch('/internal/migrations/status', {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (!response.ok) return;
      const data = await response.json();
      if (!data.authorized || data.indexingRecoveryReady !== false) return;

      let notice = document.getElementById('indexingRecoveryMigrationNotice');
      if (!notice) {
        notice = document.createElement('div');
        notice.id = 'indexingRecoveryMigrationNotice';
        notice.className = 'muted warn';
        notice.setAttribute('role', 'status');
        notice.setAttribute('aria-live', 'polite');
        card.appendChild(notice);
      }
      notice.textContent = 'A migração 010_indexing_recovery.sql ainda não foi aplicada. Ela cria somente tabelas internas para configurações e relatórios de monitoramento; não altera artigos, páginas, URLs ou anúncios.';

      let button = document.getElementById('applyIndexingRecoveryMigration');
      if (!button) {
        button = document.createElement('button');
        button.id = 'applyIndexingRecoveryMigration';
        button.type = 'button';
        button.textContent = 'Aplicar migração 010 — monitoramento';
        notice.after(button);
      }
      button.onclick = async () => {
        if (!window.confirm('Aplicar as migrações pendentes no banco Neon desta aplicação? A migração 010 cria apenas tabelas internas de monitoramento e relatórios. Nenhum conteúdo publicado, URL ou anúncio será alterado.')) return;
        button.disabled = true;
        notice.textContent = 'Aplicando atualização estrutural segura…';
        try {
          const cookie = document.cookie.split('; ').find(item => item.startsWith('csrf='));
          const csrf = cookie ? decodeURIComponent(cookie.slice(5)) : '';
          if (!csrf) throw new Error('Sessão expirada. Atualize a página e entre novamente.');
          const applied = await fetch('/internal/migrations/apply', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'x-csrf-token': csrf }
          });
          const result = await applied.json().catch(() => ({}));
          if (!applied.ok) throw new Error(result.message || result.error || 'Falha ao aplicar migrações.');
          notice.textContent = result.applied?.length
            ? 'Migrações aplicadas: ' + result.applied.join(', ') + '. Atualizando o estado…'
            : 'Nenhuma migração pendente. Atualizando o estado…';
          window.location.reload();
        } catch (error) {
          notice.textContent = error.message;
          button.disabled = false;
        }
      };
    } catch {
      // The existing migration panel remains responsible for its own status.
    }
  }

  checkRecoveryMigration();
})();
