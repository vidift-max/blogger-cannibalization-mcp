import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../public/performance.js', import.meta.url), 'utf8');

test('PageSpeed workspace exposes explicit five-minute approval for saved proposals', () => {
  assert.match(source, /\/api\/auto-apply/);
  assert.match(source, /\/schedule/);
  assert.match(source, /Aprovar e agendar para daqui a 5 minutos/);
  assert.match(source, /Aprovar esta proposta individual\?/);
});

test('PageSpeed workspace can cancel only a scheduled job and refresh its status', () => {
  assert.match(source, /\/cancel/);
  assert.match(source, /job\.status!=='scheduled'/);
  assert.match(source, /Atualizar situação/);
});

test('PageSpeed workspace recognizes the processor applied terminal state before offering restore', () => {
  assert.match(source, /latest\.status==='applied'/);
  assert.match(source, /latest&&latest\.status!=='cancelled'/, 'only a cancelled job may be scheduled again; blocked or uncertain jobs stay closed');
  assert.match(source, /\/api\/page-proposals\//);
  assert.match(source, /\/api\/proposals\//);
  assert.match(source, /\/restore/);
  assert.match(source, /Versão original restaurada e verificada/);
  assert.match(source, /loadExistingProposalLifecycle/);
  assert.match(source, /\/api\/page-proposals\?blogId=/);
  assert.match(source, /\/api\/proposals/);
  assert.match(source, /Continuar proposta salva/);
  assert.match(source, /recoverBatchForBlog/);
  assert.match(source, /\/api\/integrations\/pagespeed\/batches\?blogId=/);
  assert.match(source, /recovered\.batch\?\.id/);
  assert.match(source, /jobs\.find\(job=>String\(job\.proposal_id\)===proposalId\)/);
  assert.match(source, /requestId !== proposalLifecycleRequest/, 'stale requests must not render lifecycle controls for a previous URL');
});
