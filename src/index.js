import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { config } from './config.js';
import { openStore } from './store.js';
import { makeSyncGuard, syncIndex } from './feed.js';
import { registerTools } from './tools.js';

mkdirSync(dirname(config.dbPath), { recursive: true });
const store = openStore();
const ensureFresh = makeSyncGuard(store);
const MAX_BODY_BYTES = 1024 * 1024;

function createServer() {
  const server = new McpServer(
    { name: 'blogger-cannibalization-mcp', version: '1.0.1' },
    { capabilities: { tools: {} } }
  );
  registerTools(server, { store, ensureFresh });
  return server;
}

function checkAuth(req) {
  if (!config.authToken) return process.env.NODE_ENV !== 'production';
  const supplied = Buffer.from(req.headers.authorization || '', 'utf8');
  const expected = Buffer.from(`Bearer ${config.authToken}`, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function readBody(req) {
  if (req.method !== 'POST') return undefined;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error('Request body exceeds 1 MiB limit.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error('Invalid JSON request body.');
    error.statusCode = 400;
    throw error;
  }
}

const httpServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ ok: true, lastSync: store.metaGet('last_sync'), articles: store.allArticles().length }));
    }
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ name: 'blogger-cannibalization-mcp', readOnly: true, mcpEndpoint: '/mcp', blog: config.blogUrl }));
    }
    if (url.pathname !== '/mcp') {
      res.writeHead(404);
      return res.end();
    }
    if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
      res.writeHead(405, { allow: 'GET, POST, DELETE' });
      return res.end();
    }
    if (!checkAuth(req)) {
      res.writeHead(401, { 'www-authenticate': 'Bearer', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ error: 'unauthorized' }));
    }

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => transport.close());
    await createServer().connect(transport);
    await transport.handleRequest(req, res, await readBody(req));
  } catch (err) {
    if (res.headersSent) {
      res.destroy(err);
      return;
    }
    const status = Number.isInteger(err.statusCode) ? err.statusCode : 500;
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: status === 500 ? 'internal_server_error' : err.message }));
    if (status === 500) console.error('[http] request failed:', err.message);
  }
});

httpServer.listen(config.port, '0.0.0.0', () => {
  console.log(`[mcp] ouvindo em http://localhost:${config.port} — blog: ${config.blogUrl}`);
  syncIndex(store, { full: true })
    .then((r) => console.log(`[sync] completo: ${r.inserted + r.updated} novos/alterados, ${r.unchanged} íntegros, total no feed: ${r.total}. Servidor pronto.`))
    .catch((err) => console.error('[sync] falhou na inicialização:', err.message));
});
