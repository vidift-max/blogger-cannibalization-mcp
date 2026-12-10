import test from "node:test";
import assert from "node:assert/strict";
import worker, { runEditorialSync, validateSyncUrl } from "../src/index.js";

const syncUrl = "https://blogger-cannibalization-ai.onrender.com/internal/editorial-sync";
const env = {
  EDITORIAL_SYNC_URL: syncUrl,
  EDITORIAL_SYNC_TOKEN: "test-token-never-used-in-production"
};

test("accepts only the exact HTTPS editorial sync endpoint", () => {
  assert.equal(validateSyncUrl(syncUrl), syncUrl);
  assert.throws(() => validateSyncUrl("http://blogger-cannibalization-ai.onrender.com/internal/editorial-sync"));
  assert.throws(() => validateSyncUrl("https://example.com/internal/editorial-sync"));
  assert.throws(() => validateSyncUrl("https://blogger-cannibalization-ai.onrender.com/other"));
  assert.throws(() => validateSyncUrl(`${syncUrl}?next=https://example.com`));
});

test("health endpoint reports readiness without exposing the secret", async () => {
  const response = await worker.fetch(
    new Request("https://worker.example/healthz"),
    env
  );
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.service, "blogger-editorial-catalog-sync");
  assert.equal(body.configured, true);
  assert.equal(JSON.stringify(body).includes(env.EDITORIAL_SYNC_TOKEN), false);
});

test("health endpoint reports missing configuration", async () => {
  const response = await worker.fetch(
    new Request("https://worker.example/healthz"),
    { EDITORIAL_SYNC_URL: syncUrl }
  );
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.equal(body.ok, false);
  assert.equal(body.configured, false);
});

test("unknown routes are not exposed", async () => {
  const response = await worker.fetch(
    new Request("https://worker.example/run", { method: "POST" }),
    env
  );

  assert.equal(response.status, 404);
});

test("sync sends one authenticated POST and does not expose response content", async () => {
  let captured;
  const result = await runEditorialSync(env, async (url, options) => {
    captured = { url, options };
    return new Response(JSON.stringify({ ok: true, private: "not returned" }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  });

  assert.equal(captured.url, syncUrl);
  assert.equal(captured.options.method, "POST");
  assert.equal(captured.options.headers.Authorization, `Bearer ${env.EDITORIAL_SYNC_TOKEN}`);
  assert.equal(captured.options.body, "{}");
  assert.equal(captured.options.redirect, "manual");
  assert.deepEqual(result, { status: 200 });
});

test("sync fails closed on a non-success response", async () => {
  await assert.rejects(
    () => runEditorialSync(env, async () => new Response("private response", { status: 503 })),
    /HTTP 503/
  );
});

test("scheduled handler invokes the configured endpoint", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  let scheduledTask;

  globalThis.fetch = async (url, options) => {
    called = true;
    assert.equal(url, syncUrl);
    assert.equal(options.method, "POST");
    return new Response("{}", { status: 200 });
  };

  try {
    worker.scheduled(
      { cron: "17 8 * * *" },
      env,
      { waitUntil(promise) { scheduledTask = promise; } }
    );
    await scheduledTask;
    assert.equal(called, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('Wrangler previews use a deliberately invalid sync URL and cannot call production', async () => {
  const { readFile } = await import('node:fs/promises');
  const config = await readFile(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(config, /\[previews\.vars\]/);
  assert.match(config, /EDITORIAL_SYNC_URL = "https:\/\/preview\.invalid\/internal\/editorial-sync"/);
  assert.doesNotMatch(config, /\[previews\.vars\][\s\S]*?EDITORIAL_SYNC_TOKEN/);
});
