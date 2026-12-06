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

  if (status && owner) loadMcpStatus();
})();
