import { migrate, pool } from './db.js';

try {
  const result = await migrate();
  console.log(JSON.stringify({ ok: true, ...result }));
} catch (error) {
  console.error('[migration]', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
