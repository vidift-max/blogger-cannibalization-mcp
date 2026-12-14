import test from "node:test";
import assert from "node:assert/strict";
import worker, { runEditorialSync, runAutoApply, validateSyncUrl } from "../src/index.js";

const syncUrl = "https://blogger-cannibalization-ai.onrender.com/internal/editorial-sync";
const autoUrl = "https://blogger-cannibalization-ai.onrender.com/internal/auto-apply-due";
const env = { EDITORIAL_SYNC_URL: syncUrl, EDITORIAL_SYNC_TOKEN: "test-token-never-used-in-production" };

test("accepts only the exact HTTPS editorial sync endpoint", () => {
  assert.equal(validateSyncUrl(syncUrl), syncUrl);
  assert.throws(() => validateSyncUrl("http://blogger-cannibalization-ai.onrender.com/internal/editorial-sync"));
  assert.throws(() => validateSyncUrl("https://example.com/internal/editorial-sync"));
  assert.throws(() => validateSyncUrl("https://blogger-cannibalization-ai.onrender.com/other"));
  assert.throws(() => validateSyncUrl(`${syncUrl}?next=https://example.com`));
});

test("root and health endpoints report readiness without exposing the secret", async () => {
  for (const path of ["/", "/healthz"]) {
    const response = await worker.fetch(new Request(`https://worker.example${path}`), env);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.service, "blogger-editorial-catalog-sync");
    assert.equal(body.configured, true);
    assert.equal(JSON.stringify(body).includes(env.EDITORIAL_SYNC_TOKEN), false);
  }
});

test("root health endpoint reports missing configuration", async () => {
  const response = await worker.fetch(new Request("https://worker.example/"), { EDITORIAL_SYNC_URL: syncUrl });
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.ok, false);
  assert.equal(body.configured, false);
});

test("favicon requests are handled without a missing-resource log", async () => {
  const response = await worker.fetch(new Request("https://worker.example/favicon.ico"), env);
  assert.equal(response.status, 204);
});

test("unknown routes are not exposed", async () => {
  const response = await worker.fetch(new Request("https://worker.example/run", { method: "POST" }), env);
  assert.equal(response.status, 404);
});

test("sync sends an authenticated POST to the sync endpoint", async () => {
  let captured;
  const result = await runEditorialSync(env, async (url, options) => {
    captured = { url, options };
    return new Response("{}", { status: 200 });
  });
  assert.equal(captured.url, syncUrl);
  assert.equal(captured.options.method, "POST");
  assert.equal(captured.options.headers.Authorization, `Bearer ${env.EDITORIAL_SYNC_TOKEN}`);
  assert.equal(captured.options.body, "{}");
  assert.deepEqual(result, { status: 200 });
});

test("auto-apply sends an authenticated POST to its dedicated endpoint", async () => {
  let captured;
  const result = await runAutoApply(env, async (url, options) => {
    captured = { url, options };
    return new Response("{}", { status: 200 });
  });
  assert.equal(captured.url, autoUrl);
  assert.equal(captured.options.method, "POST");
  assert.equal(captured.options.headers.Authorization, `Bearer ${env.EDITORIAL_SYNC_TOKEN}`);
  assert.deepEqual(result, { status: 200 });
});

test("scheduled minute trigger invokes only the auto-apply processor", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  let scheduledTask;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response("{}", { status: 200 });
  };
  try {
    worker.scheduled({ cron: "* * * * *" }, env, { waitUntil(promise) { scheduledTask = promise; } });
    await scheduledTask;
    assert.deepEqual(calls.map(call => call.url), [autoUrl]);
  } finally { globalThis.fetch = originalFetch; }
});

test("daily trigger runs auto-apply and catalog sync", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  let scheduledTask;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response("{}", { status: 200 });
  };
  try {
    worker.scheduled({ cron: "17 8 * * *" }, env, { waitUntil(promise) { scheduledTask = promise; } });
    await scheduledTask;
    assert.deepEqual(calls.map(call => call.url), [autoUrl, syncUrl]);
  } finally { globalThis.fetch = originalFetch; }
});

test("daily catalog sync still runs when auto-apply returns HTTP 401", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  let scheduledTask;
  globalThis.fetch = async url => {
    calls.push(url);
    return new Response("{}", { status: url === autoUrl ? 401 : 200 });
  };
  try {
    worker.scheduled({ cron: "17 8 * * *" }, env, { waitUntil(promise) { scheduledTask = promise; } });
    await scheduledTask;
    assert.deepEqual(calls.sort(), [autoUrl, syncUrl].sort());
  } finally { globalThis.fetch = originalFetch; }
});

test("daily auto-apply failure does not block catalog sync", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  let scheduledTask;
  globalThis.fetch = async url => {
    calls.push(url);
    return new Response("{}", { status: url === autoUrl ? 401 : 200 });
  };
  try {
    worker.scheduled({ cron: "17 8 * * *" }, env, { waitUntil(promise) { scheduledTask = promise; } });
    await scheduledTask;
    assert.equal(calls.includes(autoUrl), true);
    assert.equal(calls.includes(syncUrl), true);
  } finally { globalThis.fetch = originalFetch; }
});

test("daily catalog sync failure does not reject the scheduled task", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  let scheduledTask;
  globalThis.fetch = async url => {
    calls.push(url);
    return new Response("{}", { status: url === syncUrl ? 503 : 200 });
  };
  try {
    worker.scheduled({ cron: "17 8 * * *" }, env, { waitUntil(promise) { scheduledTask = promise; } });
    await assert.doesNotReject(scheduledTask);
    assert.equal(calls.includes(autoUrl), true);
    assert.equal(calls.includes(syncUrl), true);
  } finally { globalThis.fetch = originalFetch; }
});


test('Worker Preview config uses a non-routable endpoint and does not define a production token', async () => {
  const { readFile } = await import('node:fs/promises');
  const config = await readFile(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(config, /\[previews\.vars\]/);
  assert.match(config, /EDITORIAL_SYNC_URL = "https:\/\/preview\.invalid\/internal\/editorial-sync"/);
  assert.doesNotMatch(config, /\[previews\.vars\][\s\S]*?EDITORIAL_SYNC_TOKEN/);
});
