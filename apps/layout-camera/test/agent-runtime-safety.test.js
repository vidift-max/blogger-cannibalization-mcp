import test from 'node:test';
import assert from 'node:assert/strict';
import { createInspectionAgentRuntime } from '../src/agent-command-policy.js';

const validContext = (overrides = {}) => ({
  userId: 'user-1',
  blogId: '123456789',
  captureRunId: '123e4567-e89b-42d3-a456-426614174000',
  permissionRevision: '7',
  origin: 'https://www.blogger.com',
  host: 'www.blogger.com',
  pathname: '/blog/layout',
  sessionActive: true,
  paused: false,
  stopped: false,
  permissions: { observe: true, capture: true, click: true, scroll: true, keypress: true },
  ...overrides
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('inspection runtime requires all adapters', () => {
  assert.throws(() => createInspectionAgentRuntime({}), /inspection_runtime_adapters_required/);
});

test('inspection runtime fails closed when session binding is incomplete', async () => {
  let observed = false;
  const runtime = createInspectionAgentRuntime({
    getContext: async () => validContext({ permissionRevision: '' }),
    observe: async () => { observed = true; },
    plan: async () => ({ type: 'observe' }),
    execute: async () => null
  });
  const result = await runtime.step();
  assert.equal(result.reason, 'session_binding_incomplete');
  assert.equal(observed, false);
  assert.equal(runtime.getState(), 'blocked');
});

test('inspection runtime revalidates session binding immediately before execution', async () => {
  let reads = 0;
  let executed = false;
  const runtime = createInspectionAgentRuntime({
    getContext: async () => (++reads === 1 ? validContext() : validContext({ permissionRevision: '8' })),
    observe: async () => ({ page: 'layout' }),
    plan: async () => ({ type: 'observe' }),
    execute: async () => { executed = true; }
  });
  const result = await runtime.step();
  assert.equal(result.reason, 'session_binding_changed');
  assert.equal(executed, false);
  assert.equal(runtime.getState(), 'blocked');
});

test('pause aborts an in-flight observation and prevents execution', async () => {
  const gate = deferred();
  let receivedSignal;
  let executed = false;
  const runtime = createInspectionAgentRuntime({
    getContext: async () => validContext(),
    observe: async ({ signal }) => {
      receivedSignal = signal;
      await gate.promise;
      return { page: 'layout' };
    },
    plan: async () => ({ type: 'observe' }),
    execute: async () => { executed = true; }
  });
  const pending = runtime.step();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.pause(), 'paused');
  assert.equal(receivedSignal.aborted, true);
  gate.resolve();
  const result = await pending;
  assert.equal(result.reason, 'runtime_interrupted');
  assert.equal(executed, false);
  assert.equal(runtime.getState(), 'paused');
});

test('concurrent inspection steps are rejected without a second observation', async () => {
  const gate = deferred();
  let observations = 0;
  const runtime = createInspectionAgentRuntime({
    getContext: async () => validContext(),
    observe: async () => { observations += 1; await gate.promise; return {}; },
    plan: async () => ({ type: 'observe' }),
    execute: async () => ({ ok: true })
  });
  const first = runtime.step();
  await new Promise(resolve => setImmediate(resolve));
  const second = await runtime.step();
  assert.equal(second.reason, 'step_already_running');
  assert.equal(observations, 1);
  gate.resolve();
  const firstResult = await first;
  assert.equal(firstResult.executed, true);
});

test('stop is terminal and prevents future steps', async () => {
  let observations = 0;
  const runtime = createInspectionAgentRuntime({
    getContext: async () => validContext(),
    observe: async () => { observations += 1; return {}; },
    plan: async () => ({ type: 'observe' }),
    execute: async () => null
  });
  assert.equal(runtime.stop(), 'stopped');
  const result = await runtime.step();
  assert.equal(result.executed, false);
  assert.equal(result.reason, 'runtime_not_running');
  assert.equal(observations, 0);
  assert.equal(runtime.resume(), 'stopped');
});
