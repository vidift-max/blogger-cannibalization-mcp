(() => {
  const status = document.getElementById('mcpStatus');
  const owner = document.getElementById('mcpOwner');

  async function loadMcpStatus() {
    try {
      const response = await fetch('/mcp/health', { cache: 'no-store' });
      if (!response.ok) throw new Error('health_unavailable');
      const data = await response.json();
      status.textContent = data.configured
        ? 'Servidor MCP configurado e online. Falta confirmar o cadastro e a autorização da conexão no ChatGPT.'
        : 'Servidor MCP online, mas ainda não configurado. A conexão com o GPT-6 permanece inativa.';
      status.style.color = data.configured ? '#027a48' : '#b54708';
    } catch {
      status.textContent = 'Não foi possível verificar o servidor MCP.';
      status.style.color = '#b42318';
    }

    try {
      const response = await fetch('/api/me', {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (!response.ok) return;
      const data = await response.json();
      owner.textContent = 'ID numérico da conta proprietária: ' + data.user.id;
    } catch {
      owner.textContent = 'Entre na aplicação para consultar o ID da conta proprietária.';
    }
  }

  async function loadMigrationStatus() {
    const message = document.getElementById('migrationStatus');
    const button = document.getElementById('applyMigration');
    if (!message || !button) return;
    try {
      const response = await fetch('/internal/migrations/status', {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (!response.ok) throw new Error('status_unavailable');
      const data = await response.json();
      if (!data.authorized) {
        message.textContent = 'Atualização estrutural restrita à conta autorizada pelo servidor.';
        button.hidden = true;
        return;
      }
      if (data.proposalLifecycleReady && data.internalPageLabelsReady && data.ga4PageviewsReady) {
        message.textContent = 'Estrutura atualizada. Propostas, dados internos e base de visualizações GA4 estão prontos.';
        button.hidden = true;
        return;
      }
      message.textContent = !data.proposalLifecycleReady
        ? 'A atualização estrutural das propostas está pendente. Nenhum artigo do Blogger será alterado.'
        : !data.internalPageLabelsReady
          ? 'A atualização das tags internas das páginas está pendente. Ela altera somente a estrutura do banco, não as páginas publicadas.'
          : 'A estrutura de associação GA4 e cache de visualizações está pendente. Ela altera somente o banco de dados, sem modificar artigos ou páginas publicados.';
      button.hidden = false;
      button.onclick = async () => {
        if (!window.confirm('Confirma aplicar as migrações pendentes de segurança no banco configurado para esta aplicação? Nenhum artigo será publicado ou modificado.')) return;
        button.disabled = true;
        message.textContent = 'Aplicando atualização estrutural…';
        try {
          const csrf = document.cookie.split('; ').find(item => item.startsWith('csrf='));
          const token = csrf ? decodeURIComponent(csrf.slice(5)) : '';
          if (!token) throw new Error('Atualize a página e entre novamente para validar a sessão.');
          const applied = await fetch('/internal/migrations/apply', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'x-csrf-token': token }
          });
          const result = await applied.json().catch(() => ({}));
          if (!applied.ok) throw new Error(result.message || result.error || 'Falha ao aplicar migrações.');
          message.textContent = result.applied?.length
            ? 'Atualização concluída: ' + result.applied.join(', ')
            : 'Nenhuma migração pendente. Estrutura atualizada.';
          button.hidden = true;
        } catch (error) {
          message.textContent = error.message;
          button.disabled = false;
        }
      };
    } catch {
      message.textContent = 'Não foi possível verificar a estrutura do banco. Nenhuma migração foi executada.';
      button.hidden = true;
    }
  }

  async function loadGoogleScopeStatus() {
    const target = document.getElementById('ga4ScopeStatus');
    if (!target) return;
    try {
      const response = await fetch('/api/integrations/google-scopes', {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (response.status === 401) {
        target.textContent = 'Entre na aplicação para verificar as permissões da conta Google.';
        return;
      }
      if (!response.ok) throw new Error('scope_status_unavailable');
      const data = await response.json();
      const analyticsGranted = data.analyticsReadonly || data.analyticsFull;
      target.textContent = analyticsGranted
        ? 'Permissão de leitura do Google Analytics já concedida. Ainda é necessário confirmar a propriedade GA4 de cada blog.'
        : 'A permissão de leitura do Google Analytics ainda não foi concedida. A conexão Blogger permanece intacta; nenhuma autorização foi alterada.';
      target.style.color = analyticsGranted ? '#027a48' : '#b54708';
    } catch {
      target.textContent = 'Não foi possível consultar as permissões Google. Nenhuma configuração foi modificada.';
      target.style.color = '#b42318';
    }
  }

  const ga4Button = document.getElementById('authorizeGa4');
  const ga4ActionStatus = document.getElementById('ga4ActionStatus');
  if (ga4Button) {
    const result = new URLSearchParams(window.location.search).get('ga4');
    if (result === 'connected' && ga4ActionStatus) {
      ga4ActionStatus.textContent = 'Permissão de leitura do Analytics concedida. A conexão Blogger foi preservada.';
      ga4ActionStatus.style.color = '#027a48';
    } else if (result && ga4ActionStatus) {
      ga4ActionStatus.textContent = result === 'cancelled'
        ? 'A autorização foi cancelada. Nenhuma configuração foi alterada.'
        : 'Não foi possível concluir a autorização do Analytics. A conexão Blogger foi preservada.';
      ga4ActionStatus.style.color = '#b54708';
    }
    ga4Button.addEventListener('click', () => {
      ga4Button.disabled = true;
      if (ga4ActionStatus) ga4ActionStatus.textContent = 'Redirecionando para a autorização oficial do Google…';
      window.location.assign('/api/integrations/google/analytics/authorize');
    });
  }

  if (status && owner) loadMcpStatus();
  loadMigrationStatus();
  loadGoogleScopeStatus();
})();
