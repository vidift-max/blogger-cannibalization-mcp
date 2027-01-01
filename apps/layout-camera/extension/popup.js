const status = document.getElementById('status');
async function run(type) {
  status.textContent = 'Aguarde…';
  const result = await chrome.runtime.sendMessage({ type });
  if (!result?.ok) throw new Error(result?.error || 'Operação não concluída.');
  status.textContent = result.value?.message || 'Diagnóstico enviado ao Companion.';
}
document.getElementById('pair').addEventListener('click', () => run('PAIR_WITH_COMPANION').catch(e => status.textContent = e.message));
document.getElementById('send').addEventListener('click', () => run('SEND_LAYOUT_INVENTORY').catch(e => status.textContent = e.message));
document.getElementById('disconnect').addEventListener('click', () => run('DISCONNECT_COMPANION').catch(e => status.textContent = e.message));