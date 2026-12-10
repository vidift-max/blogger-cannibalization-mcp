(() => {
  const status = document.getElementById('mcpStatus');
  const owner = document.getElementById('mcpOwner');
  const endpoint = document.getElementById('mcpEndpoint');

  async function loadMcpStatus() {
    try {
      const response = await fetch('/mcp/health', { cache: 'no-store' });
      if (!response.ok) throw new Error('health_unavailable');
      const data = await response.json();
      status.textContent = data.configured
        ? 'Servidor MCP online. A autenticação individual por token está habilitada; crie uma credencial abaixo para conectar esta conta.'
        : 'Servidor MCP indisponível para autenticação individual.';
      status.style.color = data.configured ? '#027a48' : '#b54708';
      if (endpoint) endpoint.textContent = 'Endpoint MCP: ' + window.location.origin + '/mcp';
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

  function csrfToken() {
    const cookie = document.cookie.split('; ').find(item => item.startsWith('csrf='));
    return cookie ? decodeURIComponent(cookie.slice(5)) : '';
  }

  async function loadMcpCredentials() {
    const message = document.getElementById('mcpCredentialStatus');
    const list = document.getElementById('mcpCredentialList');
    if (!message || !list) return;
    try {
      const response = await fetch('/api/editorial/mcp/credentials', {
        credentials: 'same-origin', cache: 'no-store'
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        message.textContent = response.status === 503
          ? 'A estrutura de credenciais individuais ainda depende das migrações 022–024.'
          : response.status === 401 ? 'Entre na aplicação para administrar seus tokens.' :
            'Não foi possível carregar as credenciais.';
        return;
      }
      list.replaceChildren();
      for (const credential of data.credentials || []) {
        const row = document.createElement('div');
        row.className = 'credential-row';
        const details = document.createElement('span');
        const expires = credential.expires_at ? new Date(credential.expires_at).toLocaleDateString('pt-BR') : 'sem validade';
        details.textContent = credential.name + ' — expira em ' + expires +
          (credential.revoked_at ? ' — revogado' : '');
        row.appendChild(details);
        if (!credential.revoked_at) {
          const revoke = document.createElement('button');
          revoke.type = 'button';
          revoke.textContent = 'Revogar';
          revoke.addEventListener('click', async () => {
            if (!window.confirm('Revogar este token? A conexão que o utiliza deixará de funcionar imediatamente.')) return;
            const csrf = csrfToken();
            if (!csrf) { message.textContent = 'Sessão expirada. Atualize a página e entre novamente.'; return; }
            revoke.disabled = true;
            const result = await fetch('/api/editorial/mcp/credentials/' + encodeURIComponent(credential.id), {
              method: 'DELETE', credentials: 'same-origin', headers: { 'x-csrf-token': csrf }
            });
            if (!result.ok) {
              message.textContent = 'Não foi possível revogar o token.';
              revoke.disabled = false;
              return;
            }
            message.textContent = 'Token revogado.';
            await loadMcpCredentials();
          });
          row.appendChild(revoke);
        }
        list.appendChild(row);
      }
      message.textContent = (data.credentials || []).length
        ? 'Credenciais desta conta. O token completo nunca é exibido novamente.'
        : 'Nenhum token individual criado para esta conta.';
    } catch {
      message.textContent = 'Não foi possível consultar as credenciais MCP.';
    }
  }

  async function createMcpCredential() {
    const button = document.getElementById('createMcpCredential');
    const message = document.getElementById('mcpCredentialStatus');
    const name = document.getElementById('mcpCredentialName');
    const expiry = document.getElementById('mcpCredentialExpiry');
    const output = document.getElementById('mcpNewToken');
    const outputPanel = document.getElementById('mcpNewTokenPanel');
    if (!button || !message || !name || !expiry || !output || !outputPanel) return;
    const csrf = csrfToken();
    if (!csrf) { message.textContent = 'Sessão expirada. Atualize a página e entre novamente.'; return; }
    button.disabled = true;
    message.textContent = 'Criando credencial individual…';
    output.value = '';
    outputPanel.hidden = true;
    try {
      const response = await fetch('/api/editorial/mcp/credentials', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ name: name.value, expiresInDays: Number(expiry.value) })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'credential_creation_failed');
      output.value = data.token || '';
      outputPanel.hidden = false;
      message.textContent = 'Token criado. Copie e guarde agora; por segurança, ele não poderá ser exibido novamente.';
      await loadMcpCredentials();
    } catch (error) {
      message.textContent = error.message === 'editorial_mcp_credential_limit_reached'
        ? 'Você atingiu o limite de credenciais do seu plano. Revogue uma credencial antiga ou altere o plano.'
        : error.message === 'subscription_not_active'
          ? 'Seu plano não está ativo para criar novas credenciais.'
          : 'Não foi possível criar o token. Verifique a sessão, as migrações e o limite do plano.';
    } finally { button.disabled = false; }
  }

  async function loadPlanEntitlement() {
    const target = document.getElementById('planEntitlement');
    if (!target) return;
    try {
      const response = await fetch('/api/billing/entitlement', {
        credentials: 'same-origin', cache: 'no-store'
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        target.textContent = response.status === 403
          ? 'Plano sem acesso ativo. Seus dados permanecem armazenados; novas operações estão bloqueadas.'
          : 'Não foi possível consultar o plano desta conta.';
        return;
      }
      const plan = data.subscription;
      const usage = Object.fromEntries((data.monthlyUsage || []).map(item => [item.metric, Number(item.quantity)]));
      target.textContent = 'Plano ' + plan.display_name + ' (' + plan.status + '). ' +
        'Blogs: até ' + plan.max_blogs + '. Credenciais MCP: até ' + plan.max_mcp_credentials + '. ' +
        'Solicitações MCP neste mês: ' + (usage.mcp_requests || 0) + '/' + plan.max_monthly_mcp_requests + '. ' +
        'PageSpeed: ' + (usage.pagespeed_runs || 0) + '/' + plan.max_monthly_pagespeed_runs + '. ' +
        'Rascunhos: ' + (data.monthlyDrafts || 0) + '/' + plan.max_monthly_drafts + '. ' +
        (data.paymentProviderConnected ? 'Cobrança conectada.' : 'Cobrança automática ainda não conectada.');
    } catch {
      target.textContent = 'Não foi possível consultar os limites do plano.';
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
      if (data.proposalLifecycleReady && data.internalPageLabelsReady && data.ga4PageviewsReady && data.searchConsoleIndexingReady && data.searchConsoleInspectionErrorsReady && data.onPageAuditRunsReady && data.searchConsoleRedirectDiagnosticsReady && data.indexingRecoveryReady && data.indexingRemediationActionsReady && data.pagespeedReportsReady && data.proposalBackupIntegrityReady && data.pagespeedBatchesReady && data.pageProposalBackupsReady && data.catalogSchemaReconciliationReady && data.editorialDraftsReady && data.editorialDraftAssetsReady && data.editorialGlobalAssetLibraryReady && data.editorialHtmlArchitectureReady && data.editorialDraftArchitecturePinReady && data.tenantIsolationConstraintsReady && data.editorialMcpCredentialsReady && data.plansSubscriptionsUsageReady && data.activeBloggerSelectionReady) {
        message.textContent = 'Estrutura atualizada. Biblioteca editorial, HTML, CSS, JavaScript e histórico de versões estão prontos.';
        button.hidden = true;
        return;
      }
      message.textContent = !data.proposalLifecycleReady
        ? 'A atualização estrutural das propostas está pendente. Nenhum artigo do Blogger será alterado.'
        : !data.internalPageLabelsReady
          ? 'A atualização das tags internas das páginas está pendente. Ela altera somente a estrutura do banco, não as páginas publicadas.'
          : !data.ga4PageviewsReady
          ? 'A estrutura de associação GA4 e cache de visualizações está pendente. Ela altera somente o banco de dados, sem modificar artigos ou páginas publicados.'
          : !data.searchConsoleIndexingReady
            ? 'A estrutura da Central de Indexação está pendente. Ela cria somente o histórico de inspeções do Search Console, sem modificar artigos ou páginas publicados.'
            : !data.searchConsoleInspectionErrorsReady
              ? 'A estrutura de persistência dos erros de inspeção está pendente. Ela guarda os erros por URL no histórico, sem modificar artigos ou páginas publicados.'
              : !data.onPageAuditRunsReady
                ? 'A estrutura do histórico de auditoria SEO do conteúdo está pendente. Ela salva relatórios no banco sem modificar artigos ou páginas publicados.'
                : !data.searchConsoleRedirectDiagnosticsReady
                  ? 'A estrutura de verificação atual de redirecionamentos está pendente. Ela salva somente diagnósticos HTTP para separar erros antigos do Google de redirecionamentos atuais.'
                  : !data.proposalBackupIntegrityReady
                    ? 'A proteção SHA-256 dos backups está pendente. Ela habilitará hashes para novas propostas; backups antigos permanecerão identificados como não verificados e não serão aprovados/restaurados automaticamente.'
                     : !data.pagespeedBatchesReady
                      ? 'A estrutura da fila persistente de auditorias PageSpeed está pendente. Ela cria somente o controle de lotes e o estado de retomada no banco.'
                    : !data.pageProposalBackupsReady
                      ? 'A estrutura de backups protegidos das páginas do Blogger está pendente. Nenhuma página publicada será alterada.'
                    : !data.catalogSchemaReconciliationReady
                      ? 'A correção da estrutura do catálogo está pendente. Ela restaura tabelas e colunas internas ausentes para carregar os blogs, sem alterar o conteúdo publicado.'
                    : !data.editorialDraftsReady
                      ? 'A estrutura da biblioteca de rascunhos editoriais está pendente (migração 017). Ela cria somente a tabela privada de rascunhos; não altera artigos, páginas ou qualquer conteúdo publicado no Blogger.'
                    : !data.editorialDraftAssetsReady
                      ? 'A estrutura para guardar HTML, CSS e JavaScript separados e o histórico de versões está pendente (migração 018). Ela altera somente o banco de dados; não modifica nem publica conteúdo no Blogger.'
                    : !data.editorialGlobalAssetLibraryReady
                      ? 'A biblioteca de CSS e JavaScript por cliente está pendente (migração 019). Os recursos serão compartilhados dentro da conta do cliente, nunca entre clientes.'
                    : !data.editorialHtmlArchitectureReady
                      ? 'A arquitetura HTML editorial está pendente (migração 020).'
                    : !data.editorialDraftArchitecturePinReady
                      ? 'A associação da arquitetura HTML aos rascunhos está pendente (migração 021).'
                    : !data.tenantIsolationConstraintsReady
                      ? 'As restrições de isolamento entre clientes estão pendentes (migração 022). Faça backup e revise a integridade antes de aplicar.'
                    : !data.editorialMcpCredentialsReady
                      ? 'As credenciais MCP individuais estão pendentes (migração 023).'
                    : !data.plansSubscriptionsUsageReady
                      ? 'Os planos, assinaturas e limites de consumo estão pendentes (migração 024).'
                    : 'Há migrações estruturais pendentes: ' + [['010_indexing_recovery.sql', data.indexingRecoveryReady], ['011_indexing_remediation_actions.sql', data.indexingRemediationActionsReady], ['012_pagespeed_reports.sql', data.pagespeedReportsReady], ['013_proposal_backup_integrity.sql', data.proposalBackupIntegrityReady], ['014_pagespeed_batches.sql', data.pagespeedBatchesReady], ['015_page_proposal_backups.sql', data.pageProposalBackupsReady], ['016_catalog_schema_reconciliation.sql', data.catalogSchemaReconciliationReady], ['017_editorial_drafts.sql', data.editorialDraftsReady], ['018_editorial_draft_assets.sql', data.editorialDraftAssetsReady], ['019_editorial_global_asset_library.sql', data.editorialGlobalAssetLibraryReady], ['020_editorial_html_architecture.sql', data.editorialHtmlArchitectureReady], ['021_editorial_draft_architecture_pin.sql', data.editorialDraftArchitecturePinReady], ['022_tenant_isolation_constraints.sql', data.tenantIsolationConstraintsReady], ['023_editorial_mcp_credentials.sql', data.editorialMcpCredentialsReady], ['024_plans_subscriptions_usage.sql', data.plansSubscriptionsUsageReady], ['025_active_blogger_selection.sql', data.activeBloggerSelectionReady]].filter(([, ready]) => ready === false).map(([name]) => name).join(', ') + '. Elas criam estruturas internas no banco, sem alterar artigos, páginas, tema, anúncios, URLs ou redirecionamentos.';
      button.hidden = false;
      button.onclick = async () => {
        if (!window.confirm('Confirma aplicar as migrações estruturais pendentes no banco configurado para esta aplicação? Confirme que existe um backup recente. Nenhum artigo, página, tema, anúncio ou URL será publicado ou modificado.')) return;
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

  async function loadGa4Mappings() {
    const container = document.getElementById('ga4PropertyMappings');
    const refreshButton = document.getElementById('loadGa4Properties');
    if (!container) return;
    container.textContent = 'Carregando propriedades GA4 e blogs…';
    if (refreshButton) refreshButton.disabled = true;
    try {
      const [propertyResponse, blogResponse] = await Promise.all([
        fetch('/api/integrations/google/analytics/properties', {
          credentials: 'same-origin', cache: 'no-store'
        }),
        fetch('/api/integrations/google/analytics/blogs', {
          credentials: 'same-origin', cache: 'no-store'
        })
      ]);
      const propertiesData = await propertyResponse.json().catch(() => ({}));
      const blogsData = await blogResponse.json().catch(() => ({}));
      if (!propertyResponse.ok) {
        throw new Error(propertyResponse.status === 403
          ? 'Autorize primeiro a leitura do Google Analytics.'
          : propertiesData.error || 'Não foi possível listar as propriedades GA4.');
      }
      if (!blogResponse.ok) {
        throw new Error(blogsData.error === 'ga4_schema_migration_pending'
          ? 'A atualização estrutural GA4 ainda precisa ser aplicada em Configurações.'
          : blogsData.error || 'Não foi possível carregar os blogs.');
      }
      const properties = Array.isArray(propertiesData.properties) ? propertiesData.properties : [];
      const blogs = Array.isArray(blogsData.blogs) ? blogsData.blogs : [];
      container.replaceChildren();
      if (!properties.length) {
        container.textContent = 'Nenhuma propriedade GA4 acessível foi encontrada nessa conta Google.';
        return;
      }
      if (!blogs.length) {
        container.textContent = 'Nenhum blog sincronizado foi encontrado.';
        return;
      }
      const accountNames = [...new Set(properties.map(property => property.account).filter(Boolean))];
      const intro = document.createElement('p');
      intro.textContent = properties.length + ' propriedades GA4 acessíveis em ' + (accountNames.length || 'conta(s)') + ' conta(s) do Google Analytics. Contas: ' + (accountNames.join(', ') || 'não informado') + '. Confira conta, domínio e ID antes de salvar. Nenhuma associação é automática.';
      container.appendChild(intro);
      for (const blog of blogs) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 0;border-top:1px solid #eaecf0';
        const name = document.createElement('strong');
        name.textContent = blog.name || blog.url || 'Blog';
        name.style.cssText = 'min-width:160px;flex:1';
        const select = document.createElement('select');
        select.style.cssText = 'min-width:190px;max-width:100%;padding:9px;border:1px solid #d0d5dd;border-radius:8px';
        const empty = document.createElement('option');
        empty.value = '';
        empty.textContent = 'Não vinculado';
        select.appendChild(empty);
        const blogHost = (() => {
          try { return new URL(blog.url).hostname.toLowerCase().replace(/^www\./, ''); }
          catch { return ''; }
        })();
        const propertyMatches = property => (Array.isArray(property.websiteUris) ? property.websiteUris : [])
          .some(uri => {
            try {
              const host = new URL(uri).hostname.toLowerCase().replace(/^www\./, '');
              return Boolean(blogHost && host === blogHost);
            } catch { return false; }
          });
        const matchingProperties = properties.filter(propertyMatches);
        for (const property of properties) {
          const option = document.createElement('option');
          option.value = property.id;
          const sites = Array.isArray(property.websiteUris) ? property.websiteUris.join(', ') : '';
          const streamSummary = Array.isArray(property.streams) && property.streams.length
            ? property.streams.map(stream => [stream.name, stream.type].filter(Boolean).join(' / ')).join(', ')
            : (property.streamLookupAvailable === false ? 'fluxos indisponíveis' : 'sem fluxo listado');
          option.textContent = property.displayName + ' · Conta: ' + (property.account || 'não informada') +
            (sites ? ' · Site: ' + sites : '') + ' · Fluxos: ' + streamSummary + ' · ID: ' + property.id +
            (propertyMatches(property) ? ' · domínio correspondente' : '');
          select.appendChild(option);
        }
        select.value = blog.ga4_property_id || '';
        const siteHint = document.createElement('span');
        siteHint.className = 'muted';
        siteHint.style.cssText = 'display:block;flex-basis:100%;padding-left:4px';
        const selectedProperty = () => properties.find(item => item.id === select.value);
        const updateSiteHint = () => {
          const property = selectedProperty();
          const sites = property?.websiteUris?.length ? property.websiteUris.join(', ') : '';
          const blogUrl = blog.url || 'URL do blog indisponível';
          const selectedMatches = property ? propertyMatches(property) : false;
          const matchMessage = !property
            ? (matchingProperties.length === 1
                ? 'Correspondência exata encontrada na propriedade ' + matchingProperties[0].id + ' (não vinculada automaticamente).'
                : matchingProperties.length > 1
                  ? 'Mais de uma propriedade usa este domínio; escolha após conferir os IDs.'
                  : 'Nenhuma propriedade GA4 retornada corresponde exatamente ao domínio deste blog.')
            : selectedMatches
              ? 'O domínio da propriedade corresponde ao blog.'
              : 'ATENÇÃO: o domínio selecionado não corresponde ao domínio deste blog.';
          const streamDetails = property?.streams?.length
            ? ' · Fluxos: ' + property.streams.map(stream => [stream.name, stream.type].filter(Boolean).join(' / ')).join(', ')
            : '';
          siteHint.textContent = 'Endereço do blog: ' + blogUrl + ' · Conta GA4: ' + (property?.account || 'não selecionada') +
            ' · Site cadastrado na propriedade GA4: ' +
            (sites || (property?.streamLookupAvailable === false ? 'não foi possível consultar os fluxos' : 'não identificado')) +
            streamDetails + ' · ' + matchMessage;
          siteHint.style.color = property && selectedMatches ? '#027a48' : '#b54708';
        };
        select.addEventListener('change', updateSiteHint);
        updateSiteHint();
        const save = document.createElement('button');
        save.type = 'button';
        save.textContent = 'Salvar';
        const feedback = document.createElement('span');
        feedback.className = 'muted';
        save.addEventListener('click', async () => {
          save.disabled = true;
          feedback.textContent = 'Salvando…';
          try {
            const csrfCookie = document.cookie.split('; ').find(item => item.startsWith('csrf='));
            const csrf = csrfCookie ? decodeURIComponent(csrfCookie.slice(5)) : '';
            if (!csrf) throw new Error('Sessão expirada. Atualize a página e entre novamente.');
            const response = await fetch('/api/integrations/google/analytics/blogs/' + encodeURIComponent(blog.id), {
              method: 'PUT',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
              body: JSON.stringify({ propertyId: select.value || null })
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.error || 'Falha ao salvar a associação.');
            feedback.textContent = 'Associação salva.';
            feedback.style.color = '#027a48';
          } catch (error) {
            feedback.textContent = error.message;
            feedback.style.color = '#b42318';
          } finally {
            save.disabled = false;
          }
        });
        row.append(name, select, save, feedback, siteHint);
        container.appendChild(row);
      }
    } catch (error) {
      container.textContent = error.message;
    } finally {
      if (refreshButton) refreshButton.disabled = false;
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
        ? 'Permissão de leitura do Google Analytics já concedida. Associe cada blog à propriedade GA4 correta abaixo.'
        : 'A permissão de leitura do Google Analytics ainda não foi concedida. A conexão Blogger permanece intacta; nenhuma autorização foi alterada.';
      target.style.color = analyticsGranted ? '#027a48' : '#b54708';
      const loadButton = document.getElementById('loadGa4Properties');
      if (loadButton) {
        loadButton.hidden = !analyticsGranted;
        if (analyticsGranted) loadGa4Mappings();
      }
    } catch {
      target.textContent = 'Não foi possível consultar as permissões Google. Nenhuma configuração foi modificada.';
      target.style.color = '#b42318';
    }
  }

  const ga4Button = document.getElementById('authorizeGa4');
  const ga4ActionStatus = document.getElementById('ga4ActionStatus');
  const loadGa4Button = document.getElementById('loadGa4Properties');
  if (loadGa4Button) loadGa4Button.addEventListener('click', loadGa4Mappings);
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
    ga4Button.addEventListener('click', async () => {
      ga4Button.disabled = true;
      if (ga4ActionStatus) ga4ActionStatus.textContent = 'Preparando a autorização oficial do Google…';
      try {
        const csrfCookie = document.cookie.split('; ').find(item => item.startsWith('csrf='));
        const csrf = csrfCookie ? decodeURIComponent(csrfCookie.slice(5)) : '';
        if (!csrf) throw new Error('Sessão expirada. Atualize a página e entre novamente.');
        const response = await fetch('/api/integrations/google/analytics/authorize', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'x-csrf-token': csrf }
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || typeof result.authorizationUrl !== 'string') {
          throw new Error(result.message || result.error || 'Não foi possível iniciar a autorização.');
        }
        window.location.assign(result.authorizationUrl);
      } catch (error) {
        if (ga4ActionStatus) {
          ga4ActionStatus.textContent = error.message;
          ga4ActionStatus.style.color = '#b42318';
        }
        ga4Button.disabled = false;
      }
    });
  }

  if (status && owner) loadMcpStatus();
  loadMcpCredentials();
  loadPlanEntitlement();
  const createMcpButton = document.getElementById('createMcpCredential');
  if (createMcpButton) createMcpButton.addEventListener('click', createMcpCredential);
  const copyMcpToken = document.getElementById('copyMcpToken');
  if (copyMcpToken) copyMcpToken.addEventListener('click', async () => {
    const token = document.getElementById('mcpNewToken');
    const message = document.getElementById('mcpCredentialStatus');
    if (!token || !token.value) return;
    try {
      await navigator.clipboard.writeText(token.value);
      if (message) message.textContent = 'Token copiado. Guarde-o em local seguro.';
    } catch {
      token.focus(); token.select();
      if (message) message.textContent = 'Selecione e copie o token manualmente.';
    }
  });
  loadMigrationStatus();
  loadGoogleScopeStatus();
})();
