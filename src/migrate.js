import { migrate, pool } from './db.js';

try {
  const onlyIndex = process.argv.indexOf('--only');
  const only = onlyIndex >= 0 ? process.argv[onlyIndex + 1] : null;
  if (onlyIndex >= 0 && !only) throw new Error('Informe o nome exato do arquivo de migration após --only.');
  const result = await migrate(only ? { only } : {});
  console.log(JSON.stringify({ ok: true, ...(only ? { only } : {}), ...result }));
} catch (error) {
  console.error('[migration]', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
