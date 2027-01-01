(() => {
  const status = document.getElementById('mcpStatus');

  async function loadMcpStatus() {
    if (!status) return;
    try {
      const [authorizationResponse, resourceResponse] = await Promise.all([
        fetch('/.well-known/oauth-authorization-server', { cache: 'no-store' }),
        fetch('/.well-known/oauth-protected-resource/mcp', { cache: 'no-store' })
      ]);
      if (!authorizationResponse.ok || !resourceResponse.ok) throw new Error('oauth_discovery_unavailable');
      const [authorization, resource] = await Promise.all([
        authorizationResponse.json(),
        resourceResponse.json()
      ]);
      const requiredScopes = ['editorial:catalog:read', 'editorial:sync:read'];
      const discoveryReady = Boolean(
        authorization.issuer &&
        authorization.authorization_endpoint &&
        authorization.token_endpoint &&
        authorization.registration_endpoint &&
        authorization.scopes_supported?.includes('offline_access') &&
        requiredScopes.every(scope => authorization.scopes_supported?.includes(scope)) &&
        resource.resource === window.location.origin + '/mcp' &&
        resource.authorization_servers?.includes(authorization.issuer) &&
        requiredScopes.every(scope => resource.scopes_supported?.includes(scope))
      );
      status.textContent = discoveryReady
        ? 'OAuth do servidor MCP publicado e pronto para conexão. Falta adicionar o endereço na plataforma de IA e concluir a autorização desta conta.'
        : 'O servidor respondeu, mas a descoberta OAuth ainda não passou em todas as verificações.';
      status.style.color = discoveryReady ? '#027a48' : '#b54708';
    } catch {
      status.textContent = 'Não foi possível verificar a descoberta OAuth do servidor MCP.';
      status.style.color = '#b42318';
    }
  }
  const mcpCsrf = () => { const item = document.cookie.split('; ').find(value => value.startsWith('csrf=')); return item ? decodeURIComponent(item.slice(5)) : ''; };
  async function mcpRequest(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.method && options.method !== 'GET') headers['x-csrf-token'] = mcpCsrf();
    if (options.body) headers['content-type'] = 'application/json';
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...options, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Não foi possível concluir a operação.');
    return data;
  }
  async function loadMcpSettings() {
    const toggle = document.getElementById('mcpExternalEnabled'); const message = document.getElementById('mcpConnectionSettingStatus');
    if (!toggle) return;
    try { const data = await mcpRequest('/oauth/settings'); toggle.checked = data.enabled === true; if (message) message.textContent = data.enabled ? 'Conexões externas permitidas. Cada plataforma ainda precisa da sua própria autorização.' : 'Conexões externas desativadas.'; }
    catch (error) {
      if (message) message.textContent = error.message === 'not_authenticated'
        ? 'Entre na plataforma para consultar e alterar esta preferência.'
        : 'Não foi possível consultar a preferência. Atualize a página e tente novamente.';
      toggle.disabled = true;
    }
  }
  async function loadMcpConnections() {
    const root = document.getElementById('mcpConnections'); if (!root) return; root.replaceChildren();
    try {
      const data = await mcpRequest('/oauth/connections');
      if (!data.connections?.length) { root.textContent = 'Nenhuma plataforma autorizada por enquanto.'; return; }
      for (const connection of data.connections) {
        const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:12px;align-items:center;justify-content:space-between;padding:12px 0;border-bottom:1px solid #eee';
        const label = document.createElement('span'); label.textContent = connection.client_name + ' — ' + connection.active_access_tokens + ' token(s) de acesso e ' + (connection.active_refresh_tokens || 0) + ' token(s) de renovação ativos';
        const revoke = document.createElement('button'); revoke.type = 'button'; revoke.textContent = 'Revogar'; revoke.className = 'secondary-button';
        revoke.addEventListener('click', async () => { if (!window.confirm('Revogar todos os tokens desta plataforma nesta conta?')) return; revoke.disabled = true; try { await mcpRequest('/oauth/connections/' + encodeURIComponent(connection.client_id), { method: 'DELETE' }); await loadMcpConnections(); } catch (error) { label.textContent = error.message; revoke.disabled = false; } });
        row.append(label, revoke); root.appendChild(row);
      }
    } catch (error) {
      root.textContent = error.message === 'not_authenticated'
        ? 'Entre na plataforma para consultar as plataformas autorizadas nesta conta.'
        : 'Não foi possível carregar as conexões. Atualize a página e tente novamente.';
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
      if (response.status === 401) {
        message.textContent = 'Entre na plataforma para consultar o estado das migrations.';
        message.style.color = '#b54708';
        button.hidden = true;
        return;
      }
      if (!response.ok) throw new Error('status_unavailable');
      const data = await response.json();
      if (!data.authorized) {
        message.textContent = 'Atualização estrutural restrita à conta autorizada pelo servidor.';
        message.style.color = '#b54708';
        button.hidden = true;
        return;
      }
      if (data.initialSchemaReady && data.editorialSyncReady && data.proposalLifecycleMigrationReady && data.proposalLifecycleReady && data.internalPageLabelsReady && data.ga4PageviewsReady && data.searchConsoleIndexingReady && data.searchConsoleInspectionErrorsReady && data.onPageAuditRunsReady && data.searchConsoleRedirectDiagnosticsReady && data.indexingRecoveryReady && data.indexingRemediationActionsReady && data.pagespeedReportsReady && data.proposalBackupIntegrityReady && data.pagespeedBatchesReady && data.pageProposalBackupsReady && data.catalogSchemaReconciliationReady && data.editorialDraftsReady && data.editorialDraftAssetsReady && data.editorialGlobalAssetLibraryReady && data.editorialHtmlArchitectureReady && data.editorialDraftArchitecturePinReady && data.editorialHtmlArchitectureScopesReady && data.editorialResearchSessionsReady && data.editorialMediaAssetsReady && data.editorialMcpOauthGrantsReady && data.editorialMcpAuthorizationRequestsReady && data.editorialSelectedBlogReady && data.editorialDraftCssPositionReady && data.editorialMediaSlotConfirmationReady && data.editorialAssetsPerBlogReady && data.editorialAutoApplyQueueReady && data.editorialBlogProfilesReady && data.editorialIssueStatesReady && data.tenantOwnershipConstraintsReady && data.bloggerThemeArchitecturesReady && data.bloggerOAuthPendingStatesReady && data.postBackupVerificationFailedReady && data.advancedMigrationsReady) {
        message.textContent = 'Estrutura atualizada. Biblioteca editorial, HTML, CSS, JavaScript e histórico de versões estão prontos.';
        message.style.color = '#027a48';
        button.hidden = true;
        return;
      }
      message.textContent = !data.advancedMigrationsReady
        ? 'As migrações avançadas de captura, inteligência editorial e monetização estão pendentes: ' + (data.pendingAdvancedMigrationFiles || []).join(', ') + '. A execução permanece bloqueada até revisão e teste isolado.'
        : !data.initialSchemaReady
        ? 'A estrutura inicial do banco está pendente (migração 001).'
        : !data.editorialSyncReady
          ? 'A estrutura de sincronização editorial está pendente (migração 002).'
        : !data.proposalLifecycleMigrationReady
          ? 'A migração inicial do ciclo de vida das propostas está pendente (migração 003).'
        : !data.proposalLifecycleReady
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
                      ? 'A biblioteca global compartilhada de CSS e JavaScript está pendente (migração 019). Ela cria somente o armazenamento versionado da biblioteca e a referência da versão usada por cada rascunho; não altera artigos, páginas ou temas publicados.'
                     : !data.editorialAssetsPerBlogReady
                      ? 'A separação da arquitetura HTML e da biblioteca de CSS/JavaScript por blog está pendente (migração 030). Ela apenas organiza os modelos já salvos por blog; não publica nem altera artigos e páginas.'
                    : !data.editorialAutoApplyQueueReady
                      ? 'A fila persistente de aprovações individuais de correção está pendente (migração 031). Ela cria somente o controle interno de aprovações com prazo; não altera artigos ou páginas publicados.'
                    : !data.editorialBlogProfilesReady
                      ? 'O perfil global do Blogger está pendente (migração 032). Essa estrutura guarda idioma, nicho, público, objetivo e evidências do blog selecionado, separados por usuário.'
                    : !data.editorialIssueStatesReady
                      ? 'O histórico de alertas está pendente (migração 033). Ele registra alertas pendentes, resolvidos após nova auditoria e reabertos se o problema reaparecer.'
                    : !data.tenantOwnershipConstraintsReady
                      ? 'A proteção de propriedade por usuário e Blogger está pendente (migração 034). Ela adiciona restrições no banco para impedir associações cruzadas; se encontrar dados inconsistentes, interrompe sem reatribuir registros.'
                    : !data.bloggerThemeArchitecturesReady
                      ? 'A estrutura criptografada para guardar versões do XML do tema por usuário e blog está pendente (migração 035). Não modifica o tema publicado.'
                    : !data.bloggerOAuthPendingStatesReady
                      ? 'A tabela de autorizações adicionais do Blogger está pendente (migração 036). Ela guarda apenas estados OAuth temporários e de uso único.'
                    : !data.postBackupVerificationFailedReady
                      ? 'A estrutura para registrar falha de verificação do backup de artigos está pendente (migração 037). Ela não altera conteúdo do Blogger.'
                    : 'Há migrações estruturais pendentes: ' + [['010_indexing_recovery.sql', data.indexingRecoveryReady], ['011_indexing_remediation_actions.sql', data.indexingRemediationActionsReady], ['012_pagespeed_reports.sql', data.pagespeedReportsReady], ['013_proposal_backup_integrity.sql', data.proposalBackupIntegrityReady], ['014_pagespeed_batches.sql', data.pagespeedBatchesReady], ['015_page_proposal_backups.sql', data.pageProposalBackupsReady], ['016_catalog_schema_reconciliation.sql', data.catalogSchemaReconciliationReady], ['017_editorial_drafts.sql', data.editorialDraftsReady], ['018_editorial_draft_assets.sql', data.editorialDraftAssetsReady], ['019_editorial_global_asset_library.sql', data.editorialGlobalAssetLibraryReady], ['001_initial.sql', data.initialSchemaReady], ['002_editorial_sync.sql', data.editorialSyncReady], ['003_proposal_lifecycle_states.sql', data.proposalLifecycleMigrationReady], ['020_editorial_html_architecture.sql', data.editorialHtmlArchitectureReady], ['021_editorial_draft_architecture_pin.sql', data.editorialDraftArchitecturePinReady], ['022_editorial_html_architecture_scopes.sql', data.editorialHtmlArchitectureScopesReady], ['023_editorial_research_sessions.sql', data.editorialResearchSessionsReady], ['024_editorial_media_assets.sql', data.editorialMediaAssetsReady], ['025_editorial_mcp_oauth_grants.sql', data.editorialMcpOauthGrantsReady], ['026_editorial_mcp_authorization_requests.sql', data.editorialMcpAuthorizationRequestsReady], ['027_editorial_selected_blog.sql', data.editorialSelectedBlogReady], ['028_editorial_draft_css_position.sql', data.editorialDraftCssPositionReady], ['029_editorial_media_slot_confirmation.sql', data.editorialMediaSlotConfirmationReady], ['030_editorial_assets_per_blog.sql', data.editorialAssetsPerBlogReady], ['031_editorial_auto_apply_queue.sql', data.editorialAutoApplyQueueReady], ['032_editorial_blog_profiles.sql', data.editorialBlogProfilesReady], ['033_editorial_issue_states.sql', data.editorialIssueStatesReady], ['034_tenant_ownership_constraints.sql', data.tenantOwnershipConstraintsReady], ['035_blogger_theme_architectures.sql', data.bloggerThemeArchitecturesReady], ['036_blogger_oauth_pending_states.sql', data.bloggerOAuthPendingStatesReady], ['037_post_backup_verification_failed.sql', data.postBackupVerificationFailedReady]].filter(([, ready]) => ready === false).map(([name]) => name).join(', ') + '. Elas criam estruturas internas no banco, sem alterar artigos, páginas, tema, anúncios, URLs ou redirecionamentos.';
      button.hidden = false;
      message.style.color = '#b54708';
      button.onclick = () => {
        window.location.assign('/migration-control.html');
      };
    } catch {
      message.textContent = 'Não foi possível consultar o estado das migrations. Nenhuma migração foi executada por esta consulta.';
      message.style.color = '#b42318';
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
      const bloggerStatus = document.getElementById('bloggerWriteScopeStatus');
      const bloggerButton = document.getElementById('authorizeBloggerWrite');
      if (bloggerStatus) {
        bloggerStatus.textContent = data.bloggerWrite
          ? 'Permissão de escrita já concedida. A plataforma ainda exige aprovação explícita antes de cada alteração.'
          : data.bloggerReadonly
            ? 'Conexão Blogger somente leitura ativa. A permissão de escrita só será solicitada quando você decidir habilitar edição/publicação.'
            : 'Nenhuma permissão Blogger de leitura foi encontrada nesta conexão. Entre novamente com a conta Google vinculada ao Blogger.';
        bloggerStatus.style.color = data.bloggerWrite ? '#027a48' : '#b54708';
      }
      if (bloggerButton) bloggerButton.hidden = !data.blogger || data.bloggerWrite;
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

  const bloggerWriteButton = document.getElementById('authorizeBloggerWrite');
  const bloggerWriteActionStatus = document.getElementById('bloggerWriteActionStatus');
  if (bloggerWriteButton) {
    const writeResult = new URLSearchParams(window.location.search).get('bloggerWrite');
    if (writeResult && bloggerWriteActionStatus) {
      bloggerWriteActionStatus.textContent = writeResult === 'connected'
        ? 'Permissão de escrita concedida. Nenhum artigo ou página foi alterado.'
        : writeResult === 'cancelled'
          ? 'Autorização cancelada. A conexão de leitura foi preservada.'
          : writeResult === 'scope_missing'
            ? 'O Google não confirmou a permissão de escrita. Nenhuma alteração foi feita.'
            : 'Não foi possível concluir a autorização. A conexão anterior foi preservada.';
      bloggerWriteActionStatus.style.color = writeResult === 'connected' ? '#027a48' : '#b54708';
    }
    bloggerWriteButton.addEventListener('click', async () => {
      bloggerWriteButton.disabled = true;
      if (bloggerWriteActionStatus) bloggerWriteActionStatus.textContent = 'Preparando a autorização adicional do Google…';
      try {
        const csrfCookie = document.cookie.split('; ').find(item => item.startsWith('csrf='));
        const csrf = csrfCookie ? decodeURIComponent(csrfCookie.slice(5)) : '';
        if (!csrf) throw new Error('Sessão expirada. Atualize a página e entre novamente.');
        const response = await fetch('/api/integrations/google/blogger/write/authorize', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'x-csrf-token': csrf }
        });
        const result = await response.json().catch(() => ({}));
        if (result.alreadyAuthorized) {
          if (bloggerWriteActionStatus) bloggerWriteActionStatus.textContent = 'A permissão de escrita já está ativa.';
          bloggerWriteButton.hidden = true;
          return;
        }
        if (!response.ok || typeof result.authorizationUrl !== 'string') {
          throw new Error(result.message || result.error || 'Não foi possível iniciar a autorização.');
        }
        window.location.assign(result.authorizationUrl);
      } catch (error) {
        if (bloggerWriteActionStatus) {
          bloggerWriteActionStatus.textContent = error.message === 'blogger_oauth_upgrade_migration_pending'
            ? 'A estrutura segura dessa autorização ainda não foi instalada no banco. A conexão Blogger atual continua preservada; nenhuma alteração foi feita.'
            : error.message;
          bloggerWriteActionStatus.style.color = '#b42318';
        }
        bloggerWriteButton.disabled = false;
      }
    });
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

  const coverageButton = document.getElementById('runBloggerCoverage');
  if (coverageButton) {
    coverageButton.addEventListener('click', async () => {
      const statusNode = document.getElementById('bloggerCoverageStatus');
      const resultsNode = document.getElementById('bloggerCoverageResults');
      coverageButton.disabled = true;
      statusNode.textContent = 'Consultando a API do Blogger. A operação é somente leitura…';
      resultsNode.replaceChildren();
      try {
        const response = await fetch('/api/integrations/blogger/backup-coverage', {
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { accept: 'application/json' }
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok && response.status !== 206) {
          const messages = {
            blogger_readonly_scope_required: 'A conexão do Blogger precisa da permissão de leitura.',
            backup_coverage_rate_limited: 'Aguarde cinco minutos antes de repetir a conferência.',
            backup_coverage_blog_limit: 'A conta tem mais blogs do que o limite seguro desta conferência.',
            blogger_account_has_no_blogs: 'Nenhum blog foi encontrado nesta conta Blogger.',
            backup_coverage_unavailable: 'Não foi possível consultar a API do Blogger.'
          };
          throw new Error(messages[data.error] || 'A consulta não pôde ser concluída.');
        }
        const summary = document.createElement('p');
        summary.textContent = data.complete
          ? 'Conferência concluída: ' + data.completeBlogCount + ' de ' + data.blogCount + ' blogs foram lidos integralmente.'
          : 'Conferência parcial: ' + data.completeBlogCount + ' de ' + data.blogCount + ' blogs foram lidos integralmente. Não considere a contagem completa.';
        resultsNode.appendChild(summary);
        for (const blog of data.blogs || []) {
          const row = document.createElement('div');
          row.style.cssText = 'padding:10px 0;border-top:1px solid #e5e7eb';
          const heading = document.createElement('strong');
          heading.textContent = String(blog.name || 'Blog sem nome');
          const detail = document.createElement('p');
          detail.className = 'muted';
          detail.textContent = blog.complete === true
            ? String(blog.articles) + ' artigos · ' + String(blog.pages) + ' páginas · paginação completa'
            : 'Contagem incompleta. Nenhum número deve ser usado como total final.';
          row.append(heading, detail);
          resultsNode.appendChild(row);
        }
        statusNode.textContent = 'Fonte: Blogger API v3. Nenhum conteúdo foi baixado, salvo ou sincronizado.';
      } catch (error) {
        statusNode.textContent = error.message;
      } finally {
        coverageButton.disabled = false;
      }
    });
  }

  const downloadBloggerBackup = document.getElementById('downloadBloggerContentBackup');
  if (downloadBloggerBackup) {
    downloadBloggerBackup.addEventListener('click', () => {
      downloadBloggerBackup.disabled = true;
      const originalLabel = downloadBloggerBackup.textContent;
      downloadBloggerBackup.textContent = 'Preparando ZIP do Blogger…';
      const statusNode = document.getElementById('bloggerCoverageStatus');
      if (statusNode) statusNode.textContent = 'A exportação lê os blogs conectados em modo somente leitura. O navegador iniciará o download quando o ZIP estiver pronto.';
      window.location.assign('/api/integrations/blogger/backup-export');
      window.setTimeout(() => {
        downloadBloggerBackup.disabled = false;
        downloadBloggerBackup.textContent = originalLabel;
      }, 15000);
    });
  }

  if (status) loadMcpStatus();
  loadAdsenseAssistanceConsent();

  let selectedAdsenseBlogId = null;
  let adsenseAssistanceGranted = false;

  async function loadAdsenseAssistanceConsent() {
    const toggle = document.getElementById('adsenseAssistanceEnabled');
    const status = document.getElementById('adsenseAssistanceStatus');
    const connect = document.getElementById('connectAdsenseAccount');
    if (!toggle || !status) return;
    try {
      const data = await mcpRequest('/api/adsense/assistance-consent');
      selectedAdsenseBlogId = data.blog?.id || null;
      adsenseAssistanceGranted = data.enabled === true;
      toggle.checked = adsenseAssistanceGranted;
      toggle.disabled = !data.blog;
      if (connect) connect.disabled = !selectedAdsenseBlogId || !adsenseAssistanceGranted;
      status.textContent = data.blog
        ? 'Blog selecionado: ' + (data.blog.name || data.blog.url || 'blog ativo') + '. ' + (data.enabled ? 'Autorização privada ativa.' : 'Autorização ainda não concedida.')
        : 'Selecione um blog na plataforma antes de conceder esta autorização.';
      await loadAdsenseConnectionStatus();
      await loadAdsenseLearningConsent();
    } catch (error) {
      toggle.disabled = true;
      if (connect) connect.disabled = true;
      status.textContent = error.message === 'not_authenticated'
        ? 'Entre na plataforma para configurar esta autorização.'
        : 'Não foi possível consultar a autorização. Atualize a página e tente novamente.';
    }
  }
  document.getElementById('saveAdsenseAssistance')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const toggle = document.getElementById('adsenseAssistanceEnabled');
    const status = document.getElementById('adsenseAssistanceStatus');
    button.disabled = true;
    try {
      const data = await mcpRequest('/api/adsense/assistance-consent', {
        method: 'POST',
        body: JSON.stringify({ enabled: toggle.checked })
      });
      adsenseAssistanceGranted = data.enabled === true;
      const connect = document.getElementById('connectAdsenseAccount');
      if (connect) connect.disabled = !selectedAdsenseBlogId || !adsenseAssistanceGranted;
      status.textContent = data.enabled
        ? 'Autorização privada salva para ' + data.blog_name + '. Agora você pode conectar a conta Google AdSense separadamente.'
        : 'Autorização revogada para ' + data.blog_name + '.';
      status.style.color = '#027a48';
      await loadAdsenseConnectionStatus();
    } catch (error) {
      status.textContent = 'Não foi possível salvar: ' + error.message;
      status.style.color = '#b42318';
    } finally {
      button.disabled = false;
    }
  });

  async function loadAdsenseConnectionStatus() {
    const status = document.getElementById('adsenseConnectionStatus');
    const connect = document.getElementById('connectAdsenseAccount');
    const report = document.getElementById('loadAdsenseReport');
    const revoke = document.getElementById('revokeAdsenseConnection');
    if (!status) return;
    try {
      const data = await mcpRequest('/api/integrations/google/adsense/status');
      status.textContent = data.connected
        ? 'Conta Google AdSense conectada em modo somente leitura.'
        : data.oauth_authorized && !data.assistance_active
          ? 'Conexão Google ainda autorizada, mas o acesso privado ao blog está desativado. Você pode revogar a conexão Google abaixo ou reativar o consentimento privado.'
          : 'Conta Google AdSense ainda não conectada.';
      status.style.color = data.connected ? '#027a48' : '#667085';
      if (connect) connect.disabled = !selectedAdsenseBlogId || !adsenseAssistanceGranted || data.oauth_authorized;
      if (report) report.disabled = !selectedAdsenseBlogId || !adsenseAssistanceGranted || !data.connected;
      if (revoke) revoke.disabled = !data.oauth_authorized;
    } catch (error) {
      status.textContent = 'Não foi possível verificar a conexão AdSense: ' + error.message;
      if (connect) connect.disabled = !selectedAdsenseBlogId || !adsenseAssistanceGranted;
      if (report) report.disabled = true;
      if (revoke) revoke.disabled = true;
    }
  }

  document.getElementById('connectAdsenseAccount')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const status = document.getElementById('adsenseConnectionStatus');
    if (!selectedAdsenseBlogId || !adsenseAssistanceGranted) {
      if (status) status.textContent = 'Conceda e salve primeiro a autorização privada deste blog.';
      return;
    }
    button.disabled = true;
    try {
      const data = await mcpRequest('/api/integrations/google/adsense/authorize', {
        method: 'POST',
        body: JSON.stringify({})
      });
      if (!data.authorizationUrl) throw new Error('authorization_url_missing');
      window.location.assign(data.authorizationUrl);
    } catch (error) {
      if (status) status.textContent = 'Não foi possível iniciar a conexão Google: ' + error.message;
      button.disabled = false;
    }
  });

  document.getElementById('refreshAdsenseStatus')?.addEventListener('click', loadAdsenseConnectionStatus);

  document.getElementById('loadAdsenseReport')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const status = document.getElementById('adsenseConnectionStatus');
    const results = document.getElementById('adsenseReportResults');
    if (!selectedAdsenseBlogId || !adsenseAssistanceGranted) {
      if (status) status.textContent = 'A autorização privada deste blog é necessária para consultar relatórios.';
      return;
    }
    button.disabled = true;
    if (results) results.textContent = 'Consultando relatório AdSense dos últimos 30 dias…';
    try {
      const data = await mcpRequest('/api/integrations/google/adsense/reports?blogId=' + encodeURIComponent(selectedAdsenseBlogId));
      if (!results) return;
      results.replaceChildren();
      const heading = document.createElement('p');
      heading.textContent = 'Relatório de ' + (data.blog?.name || 'blog selecionado') + ' (' + (data.report_start_date || 'período indisponível') + ' a ' + (data.report_end_date || 'período indisponível') + ')';
      results.append(heading);
      const metrics = data.metrics || {};
      const currency = data.currency_code;
      const format = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
      const lines = [
        'Impressões: ' + format(metrics.impressions),
        'Solicitações de anúncio: ' + format(metrics.ad_requests),
        'Solicitações correspondidas: ' + format(metrics.matched_ad_requests),
        'Cliques: ' + format(metrics.clicks),
        'Ganhos estimados: ' + (currency ? currency + ' ' : '') + format(metrics.estimated_earnings)
      ];
      const list = document.createElement('ul');
      for (const line of lines) {
        const item = document.createElement('li');
        item.textContent = line;
        list.append(item);
      }
      results.append(list);
      const note = document.createElement('p');
      note.textContent = data.has_activity
        ? 'A API retornou atividade de anúncios no período. Isso não representa garantia de receita futura.'
        : 'Nenhuma atividade de anúncios foi registrada no período consultado. Código de anúncio ou status READY, isoladamente, não provam exibição.';
      results.append(note);
    } catch (error) {
      if (results) results.textContent = 'Não foi possível consultar o relatório: ' + error.message;
    } finally {
      await loadAdsenseConnectionStatus();
    }
  });

  document.getElementById('revokeAdsenseConnection')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const status = document.getElementById('adsenseConnectionStatus');
    button.disabled = true;
    try {
      await mcpRequest('/api/integrations/google/adsense/revoke', {
        method: 'POST',
        body: JSON.stringify({})
      });
      if (status) status.textContent = 'Conexão Google AdSense revogada.';
      const results = document.getElementById('adsenseReportResults');
      if (results) results.textContent = '';
      await loadAdsenseConnectionStatus();
    } catch (error) {
      if (status) status.textContent = 'Não foi possível revogar a conexão: ' + error.message;
      button.disabled = false;
    }
  });

  async function loadAdsenseLearningConsent() {
    const toggle=document.getElementById('adsenseCollectiveLearningEnabled');
    const status=document.getElementById('adsenseCollectiveLearningStatus');
    const save=document.getElementById('saveAdsenseCollectiveLearning');
    if(!toggle||!status)return;
    if(!selectedAdsenseBlogId) {
      toggle.checked=false;toggle.disabled=true;if(save)save.disabled=true;
      status.textContent='Selecione um blog antes de configurar o aprendizado coletivo.';
      return;
    }
    try {
      const data=await mcpRequest('/api/integrations/google/adsense/learning-consent?blogId='+encodeURIComponent(selectedAdsenseBlogId));
      toggle.checked=data.active===true;toggle.disabled=false;if(save)save.disabled=false;
      status.textContent=data.active
        ? 'Aprendizado coletivo autorizado para este blog. As observações ainda exigem revisão e aprovação.'
        : 'Aprendizado coletivo desativado para este blog.';
    } catch(error) {
      toggle.disabled=true;if(save)save.disabled=true;
      status.textContent='Não foi possível consultar o consentimento coletivo: '+error.message;
    }
  }
  document.getElementById('saveAdsenseCollectiveLearning')?.addEventListener('click',async event=>{
    const button=event.currentTarget;
    const toggle=document.getElementById('adsenseCollectiveLearningEnabled');
    const status=document.getElementById('adsenseCollectiveLearningStatus');
    if(!selectedAdsenseBlogId||!toggle)return;
    button.disabled=true;
    try {
      const data=await mcpRequest('/api/integrations/google/adsense/learning-consent',{
        method:'POST',body:JSON.stringify({blogId:selectedAdsenseBlogId,enabled:toggle.checked})
      });
      status.textContent=data.active
        ? 'Consentimento coletivo salvo. Novas observações elegíveis poderão entrar na fila de revisão.'
        : 'Consentimento revogado. Observações compartilháveis foram retiradas de coortes e as coortes afetadas foram reavaliadas.';
      status.style.color='#027a48';
    } catch(error) {
      status.textContent='Não foi possível salvar o consentimento: '+error.message;
      status.style.color='#b42318';
    } finally {button.disabled=false;}
  });

  async function adminRequest(path,options={}) {
    const headers={...(options.headers||{})};
    if(options.method&&options.method!=='GET')headers['x-csrf-token']=mcpCsrf();
    if(options.body)headers['content-type']='application/json';
    const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options,headers});
    const data=await response.json().catch(()=>({}));
    return {response,data};
  }
  function appendAdminText(parent,textValue,tag='p') {
    const node=document.createElement(tag);node.textContent=String(textValue??'');parent.appendChild(node);return node;
  }
  async function refreshMonetizationAdmin() {
    const panel=document.getElementById('monetizationAdminPanel');
    const status=document.getElementById('monetizationAdminStatus');
    const observationsRoot=document.getElementById('monetizationAdminObservations');
    const cohortsRoot=document.getElementById('monetizationAdminCohorts');
    if(!panel||!status||!observationsRoot||!cohortsRoot)return;
    status.textContent='Consultando fila administrativa…';
    try {
      const queue=await adminRequest('/api/admin/monetization/observations');
      if(queue.response.status===403){panel.hidden=true;return;}
      if(!queue.response.ok)throw new Error(queue.data.reason||'admin_queue_unavailable');
      panel.hidden=false;observationsRoot.replaceChildren();cohortsRoot.replaceChildren();
      if(!queue.data.items?.length)appendAdminText(observationsRoot,'Nenhuma observação pendente.');
      for(const item of queue.data.items||[]) {
        const card=document.createElement('article');card.className='tile';
        appendAdminText(card,item.niche_confirmed||'Nicho não confirmado','strong');
        appendAdminText(card,'Confiança do nicho: '+(item.niche_confidence||'unknown')+' · Aprovação declarada/observada: '+(item.approval_state||'unknown'));
        appendAdminText(card,'Exibição: '+(item.ad_serving_state||'unknown')+' · Artigos atuais: '+(item.current_article_count??'indisponível')+' · Páginas: '+(item.current_page_count??'indisponível'));
        appendAdminText(card,'Contagem histórica declarada (não verificada): '+(item.historical_article_count??'não informada')+' · Data informada: '+(item.approval_date||'não informada'));
        appendAdminText(card,'Evidência: '+(item.evidence_type||'não informada')+' · Confiança: '+(item.evidence_confidence||'unverified'));
        const actions=document.createElement('div');actions.style.cssText='display:flex;gap:8px;flex-wrap:wrap';
        for(const decision of ['approve','reject']) {
          const button=document.createElement('button');button.type='button';button.textContent=decision==='approve'?'Aprovar observação':'Rejeitar observação';
          button.addEventListener('click',async()=>{
            const reason=window.prompt('Informe a justificativa da revisão (mínimo de 8 caracteres):');
            if(!reason||reason.trim().length<8)return;
            button.disabled=true;
            try {
              const result=await adminRequest('/api/admin/monetization/observations/'+encodeURIComponent(item.id)+'/review',{
                method:'POST',body:JSON.stringify({decision,reason})
              });
              if(!result.response.ok)throw new Error(result.data.reason||'review_failed');
              await refreshMonetizationAdmin();
            } catch(error){status.textContent='Falha na revisão: '+error.message;button.disabled=false;}
          });
          actions.appendChild(button);
        }
        card.appendChild(actions);observationsRoot.appendChild(card);
      }
      const cohorts=await adminRequest('/api/admin/monetization/cohorts');
      if(!cohorts.response.ok)throw new Error(cohorts.data.reason||'cohort_list_unavailable');
      if(!cohorts.data.items?.length)appendAdminText(cohortsRoot,'Nenhuma coorte registrada.');
      for(const cohort of cohorts.data.items||[]) {
        const card=document.createElement('article');card.className='tile';
        appendAdminText(card,cohort.niche+' · '+cohort.cohort_size+' blogs · '+cohort.status,'strong');
        appendAdminText(card,cohort.pattern_summary);
        appendAdminText(card,'Confiança: '+cohort.confidence+' · Atualizada: '+(cohort.updated_at||''));
        if(['draft','review'].includes(cohort.status)) {
          const actions=document.createElement('div');actions.style.cssText='display:flex;gap:8px;flex-wrap:wrap';
          for(const decision of ['approve','retire']) {
            const button=document.createElement('button');button.type='button';button.textContent=decision==='approve'?'Aprovar e liberar ao MCP':'Retirar coorte';
            button.addEventListener('click',async()=>{
              const reason=window.prompt('Justificativa da decisão (mínimo de 8 caracteres):');
              if(!reason||reason.trim().length<8)return;
              button.disabled=true;
              try {
                const result=await adminRequest('/api/admin/monetization/cohorts/'+encodeURIComponent(cohort.id)+'/review',{
                  method:'POST',body:JSON.stringify({decision,reason})
                });
                if(!result.response.ok)throw new Error(result.data.reason||'cohort_review_failed');
                await refreshMonetizationAdmin();
              } catch(error){status.textContent='Falha na revisão da coorte: '+error.message;button.disabled=false;}
            });
            actions.appendChild(button);
          }
          card.appendChild(actions);
        }
        cohortsRoot.appendChild(card);
      }
      status.textContent='Fila e coortes atualizadas. Somente coortes aprovadas são disponibilizadas ao MCP Editorial.';
    } catch(error) {
      status.textContent='Área administrativa indisponível: '+error.message;
      if(!panel.hidden)appendAdminText(observationsRoot,error.message);
    }
  }
  document.getElementById('refreshMonetizationAdmin')?.addEventListener('click',refreshMonetizationAdmin);
  document.getElementById('curateMonetizationCohorts')?.addEventListener('click',async event=>{
    const button=event.currentTarget;const status=document.getElementById('monetizationAdminStatus');
    button.disabled=true;status.textContent='Agrupando somente observações aprovadas, consentidas e ainda não vinculadas a uma coorte…';
    try {
      const result=await adminRequest('/api/admin/monetization/cohorts/draft',{method:'POST',body:JSON.stringify({})});
      if(!result.response.ok)throw new Error(result.data.reason||'cohort_curation_failed');
      status.textContent='Rascunhos criados: '+String(result.data.created||0)+'. '+(result.data.note||'');
      await refreshMonetizationAdmin();
    } catch(error){status.textContent='Não foi possível gerar coortes: '+error.message;}
    finally{button.disabled=false;}
  });
  refreshMonetizationAdmin();

  loadMcpSettings();
  loadMcpConnections();
  document.getElementById('saveMcpExternalEnabled')?.addEventListener('click', async event => {
    const button = event.currentTarget; const toggle = document.getElementById('mcpExternalEnabled'); const message = document.getElementById('mcpConnectionSettingStatus'); button.disabled = true;
    try { const data = await mcpRequest('/oauth/settings', { method: 'POST', body: JSON.stringify({ enabled: toggle.checked }) }); message.textContent = data.enabled ? 'Conexões externas ativadas. Cada plataforma deve ser autorizada separadamente.' : 'Conexões externas desativadas. Tokens existentes deixam de ser aceitos imediatamente.'; message.style.color = '#027a48'; }
    catch (error) { message.textContent = error.message + ' Verifique sua sessão e tente novamente.'; message.style.color = '#b42318'; }
    finally { button.disabled = false; }
  });
  loadMigrationStatus();
  loadGoogleScopeStatus();
})();
