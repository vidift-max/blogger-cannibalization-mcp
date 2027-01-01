const status = document.getElementById('status');
async function run(type) {
  status.textContent = 'Aguarde…';
  const result = await chrome.runtime.sendMessage({ type });
  if (!result?.ok) throw new Error(result?.error || 'Operação não concluída.');
  status.textContent = result.value?.message || 'Diagnóstico enviado ao Companion.';
}
document.getElementById('pair').addEventListener('click', async () => {
  try {
    const granted = await chrome.permissions.request({ origins: ['http://127.0.0.1/*'] });
    if (!granted) throw new Error('Permissão local não concedida.');
    await run('PAIR_WITH_COMPANION');
  } catch (error) { status.textContent = error.message; }
});
document.getElementById('send').addEventListener('click', () => run('SEND_LAYOUT_INVENTORY').catch(e => status.textContent = e.message));
document.getElementById('disconnect').addEventListener('click', () => run('DISCONNECT_COMPANION').catch(e => status.textContent = e.message));