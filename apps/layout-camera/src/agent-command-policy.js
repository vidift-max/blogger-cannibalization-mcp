const ALLOWED_HOST = 'www.blogger.com';
const ALLOWED_PATHS = [/^\/blog\/layout(?:\/|$)/, /^\/blog\/settings(?:\/|$)/];
const MAX_SCROLL_PX = 800;
const ALLOWED_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', 'Tab', 'Escape']);
const MUTATION_WORDS = /\b(save|salvar|publish|publicar|delete|excluir|remove|remover|apply|aplicar|submit|enviar|ativar|desativar|edit|editar|update|atualizar|change|alterar|add|adicionar|create|criar|enable|disable|activate|deactivate)\b/i;

function reject(reason) {
  return { ok: false, reason };
}

function validTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (typeof target.id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,160}$/.test(target.id)) return false;
  if (!['dom', 'visual'].includes(target.source)) return false;
  if (target.source === 'visual') {
    const { x, y, width, height, viewportWidth, viewportHeight } = target;
    return [x, y, width, height, viewportWidth, viewportHeight].every(Number.isFinite) &&
      viewportWidth > 0 && viewportHeight > 0 && width > 0 && height > 0 &&
      x >= 0 && y >= 0 && x + width <= viewportWidth && y + height <= viewportHeight;
  }
  return true;
}

function looksLikeMutationTarget(target) {
  if (!target) return false;
  const descriptor = [target.label, target.text, target.ariaLabel].filter(Boolean).join(' ').trim();
  // Unknown or unlabeled controls are ambiguous; inspection must fail closed.
  if (!descriptor) return true;
  return MUTATION_WORDS.test(descriptor);
}

/**
 * Validate a single agent command before the native/browser adapter sees it.
 * This is a policy gate, not an automation implementation.
 */
export function validateInspectionCommand(command, context = {}) {
  if (!context.sessionActive || context.paused || context.stopped) return reject('session_not_active');
  if (context.host !== ALLOWED_HOST || context.origin !== 'https://www.blogger.com' || !ALLOWED_PATHS.some(pattern => pattern.test(String(context.pathname || '')))) {
    return reject('page_outside_inspection_allowlist');
  }
  if (!command || typeof command !== 'object' || typeof command.type !== 'string') return reject('invalid_command');
  if (command.type === 'pause' || command.type === 'stop') return { ok: true, command: { type: command.type } };

  const requiredPermission = ({
    observe: 'observe',
    capture: 'capture',
    click: 'click',
    open_panel: 'click',
    close_panel: 'click',
    scroll: 'scroll',
    keypress: 'keypress'
  })[command.type];
  if (!requiredPermission) return reject('command_not_allowed');
  // Every capability is opt-in for the active inspection session. Missing,
  // malformed, or false permission values fail closed.
  if (!context.permissions || typeof context.permissions !== 'object' ||
      context.permissions[requiredPermission] !== true) {
    return reject('permission_not_granted');
  }

  if (command.type === 'observe' || command.type === 'capture') {
    return { ok: true, command: { type: command.type } };
  }

  if (command.type === 'click' || command.type === 'open_panel' || command.type === 'close_panel') {
    const target = command.target;
    if (!validTarget(target)) return reject('invalid_target');
    if (command.type === 'click' && target.source === 'visual' && target.width * target.height > target.viewportWidth * target.viewportHeight * 0.2) {
      return reject('visual_target_too_broad');
    }
    if (looksLikeMutationTarget(target)) return reject('mutation_control_blocked');
    return { ok: true, command: { type: command.type, target: { ...target } } };
  }

  if (command.type === 'scroll') {
    if (command.target && !validTarget(command.target)) return reject('invalid_scroll_target');
    const deltaX = Number(command.deltaX || 0);
    const deltaY = Number(command.deltaY || 0);
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY) ||
        Math.abs(deltaX) > MAX_SCROLL_PX || Math.abs(deltaY) > MAX_SCROLL_PX ||
        (deltaX === 0 && deltaY === 0)) return reject('scroll_limit_exceeded');
    return { ok: true, command: { type: 'scroll', target: command.target ? { ...command.target } : null, deltaX, deltaY } };
  }

  if (command.type === 'keypress') {
    if (!ALLOWED_KEYS.has(command.key)) return reject('key_not_allowed');
    return { ok: true, command: { type: 'keypress', key: command.key } };
  }

  return reject('command_not_allowed');
}

export const inspectionCommandLimits = Object.freeze({
  maxScrollPixelsPerAction: MAX_SCROLL_PX,
  allowedKeys: Object.freeze([...ALLOWED_KEYS]),
  allowedHost: ALLOWED_HOST,
  allowedPaths: Object.freeze(['/blog/layout', '/blog/settings'])
});


const SESSION_BINDING_FIELDS = Object.freeze([
  ['userId', 'user_id'],
  ['blogId', 'blog_id'],
  ['captureRunId', 'capture_run_id'],
  ['permissionRevision', 'permission_revision'],
  ['origin', 'origin']
]);

function sessionBinding(context) {
  const binding = {};
  for (const [camel, snake] of SESSION_BINDING_FIELDS) {
    const value = context?.[camel] ?? context?.[snake];
    if (value !== undefined && value !== null) binding[camel] = String(value);
  }
  return binding;
}

const REQUIRED_SESSION_BINDING_FIELDS = Object.freeze(['userId', 'blogId', 'captureRunId', 'permissionRevision', 'origin']);

function hasCompleteSessionBinding(binding) {
  return REQUIRED_SESSION_BINDING_FIELDS.every(field => typeof binding[field] === 'string' && binding[field].trim().length > 0);
}

function sameSessionBinding(expected, actual) {
  const current = sessionBinding(actual);
  const keys = new Set([...Object.keys(expected), ...Object.keys(current)]);
  for (const key of keys) {
    if (!Object.hasOwn(expected, key) || !Object.hasOwn(current, key) || expected[key] !== current[key]) return false;
  }
  return true;
}

/**
 * Create a deterministic, one-command-at-a-time inspection runtime.
 * Adapters are injected by the host; this module itself has no browser,
 * network, timer, or Blogger access. It is not an autonomous service.
 */
export function createInspectionAgentRuntime({ observe, plan, execute, getContext }) {
  if (![observe, plan, execute, getContext].every(value => typeof value === 'function')) {
    throw new TypeError('inspection_runtime_adapters_required');
  }

  let state = 'ready';
  let inFlight = false;
  let sequence = 0;
  let activeController = null;

  async function step() {
    if (state === 'paused' || state === 'stopped') return { state, executed: false, reason: 'runtime_not_running' };
    if (inFlight) return { state, executed: false, reason: 'step_already_running' };
    inFlight = true;
    const controller = new AbortController();
    activeController = controller;
    let executionStarted = false;
    try {
      const context = await getContext();
      const expectedSessionBinding = sessionBinding(context);
      if (!hasCompleteSessionBinding(expectedSessionBinding)) {
        state = 'blocked';
        return { state, executed: false, reason: 'session_binding_incomplete' };
      }
      if (!context?.sessionActive || context.paused || context.stopped) {
        state = context?.stopped ? 'stopped' : context?.paused ? 'paused' : 'blocked';
        return { state, executed: false, reason: 'session_not_active' };
      }
      const observation = await observe({ signal: controller.signal });
      if (controller.signal.aborted || (state !== 'ready' && state !== 'running')) {
        return { state, executed: false, reason: 'runtime_interrupted' };
      }
      const proposed = await plan(observation, { signal: controller.signal });
      if (controller.signal.aborted || (state !== 'ready' && state !== 'running')) {
        return { state, executed: false, reason: 'runtime_interrupted' };
      }
      // Refresh authorization immediately before execution; remote pause/stop
      // may have arrived while observation or planning was in progress.
      const executionContext = await getContext();
      if (controller.signal.aborted || (state !== 'ready' && state !== 'running')) {
        return { state, executed: false, reason: 'runtime_interrupted' };
      }
      if (!sameSessionBinding(expectedSessionBinding, executionContext)) {
        state = 'blocked';
        return { state, executed: false, reason: 'session_binding_changed' };
      }
      if (!executionContext?.sessionActive || executionContext.paused || executionContext.stopped) {
        state = executionContext?.stopped ? 'stopped' : executionContext?.paused ? 'paused' : 'blocked';
        return { state, executed: false, reason: 'session_not_active' };
      }
      const validation = validateInspectionCommand(proposed, executionContext);
      if (!validation.ok) {
        state = 'blocked';
        return { state, executed: false, reason: validation.reason };
      }
      if (validation.command.type === 'pause') {
        state = 'paused';
        return { state, executed: false, reason: 'paused_by_plan' };
      }
      if (validation.command.type === 'stop') {
        state = 'stopped';
        return { state, executed: false, reason: 'stopped_by_plan' };
      }
      state = 'running';
      executionStarted = true;
      const result = await execute(validation.command, {
        sequence: ++sequence,
        observation,
        signal: controller.signal
      });
      if (controller.signal.aborted || state === 'paused' || state === 'stopped') {
        return {
          state,
          executed: true,
          interrupted: true,
          reason: 'runtime_interrupted_during_execution',
          sequence,
          result
        };
      }
      if (state === 'running') state = 'ready';
      return { state, executed: true, sequence, result };
    } catch (error) {
      if (controller.signal.aborted || state === 'paused' || state === 'stopped') {
        return {
          state,
          executed: executionStarted,
          interrupted: true,
          reason: 'runtime_interrupted',
          ...(executionStarted ? { sequence } : {})
        };
      }
      state = 'blocked';
      return { state, executed: false, reason: 'runtime_adapter_error', error };
    } finally {
      if (activeController === controller) activeController = null;
      inFlight = false;
    }
  }

  return Object.freeze({
    step,
    pause() {
      if (state !== 'stopped') {
        state = 'paused';
        activeController?.abort('runtime_paused');
      }
      return state;
    },
    resume() { if (state === 'paused') state = 'ready'; return state; },
    stop() {
      state = 'stopped';
      activeController?.abort('runtime_stopped');
      return state;
    },
    getState() { return state; }
  });
}
