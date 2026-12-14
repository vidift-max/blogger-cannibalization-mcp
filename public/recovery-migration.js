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

      let link = document.getElementById('reviewAllMigrations');
      if (!link) {
        link = document.createElement('a');
        link.id = 'reviewAllMigrations';
        link.href = '/migration-control.html';
        link.textContent = 'Revisar todas as migrations pendentes';
        link.className = 'button secondary';
        notice.after(link);
      }
      notice.textContent += ' A execução automática foi removida desta tela porque o botão geral pode incluir outras migrations, inclusive isolamento de usuários, arquitetura do tema e OAuth. Revise a lista completa antes de qualquer execução.';
    } catch {
      // The existing migration panel remains responsible for its own status.
    }
  }

  checkRecoveryMigration();
})();
