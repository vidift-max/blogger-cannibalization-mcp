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
      if (!data.authorized) return;
      const pending = [
        ['010_indexing_recovery.sql', data.indexingRecoveryReady],
        ['011_indexing_remediation_actions.sql', data.indexingRemediationActionsReady],
        ['012_pagespeed_reports.sql', data.pagespeedReportsReady]
      ].filter(([, ready]) => ready === false).map(([name]) => name);
      if (!pending.length) return;

      let notice = document.getElementById('indexingRecoveryMigrationNotice');
      if (!notice) {
        notice = document.createElement('div');
        notice.id = 'indexingRecoveryMigrationNotice';
        notice.className = 'muted warn';
        notice.setAttribute('role', 'status');
        notice.setAttribute('aria-live', 'polite');
        card.appendChild(notice);
      }
      notice.textContent = 'Migrações internas pendentes: ' + pending.join(', ') + '. Elas criam estruturas de apoio para monitoramento, propostas de correção e histórico PageSpeed; não alteram artigos, páginas, tema, URLs ou anúncios.';

      let button = document.getElementById('applyIndexingRecoveryMigration');
      if (!button) {
        button = document.createElement('button');
        button.id = 'applyIndexingRecoveryMigration';
        button.type = 'button';
        button.textContent = 'Aplicar migrações estruturais pendentes';
        notice.after(button);
      }
      button.onclick = async () => {
        if (!window.confirm('Aplicar todas as migrações estruturais pendentes no banco desta aplicação? Isso pode incluir tabelas internas de monitoramento, propostas e histórico PageSpeed. O processo usa transações e registro de migrações; nenhum conteúdo publicado, tema, URL ou anúncio será alterado. Confirme que há um backup recente do banco antes de continuar.')) return;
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
