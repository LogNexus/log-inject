// ─────────────────────────────────────────────
//  log-inject — patch.ts
//  Core interception layer.
//  Wraps every console method, builds LogEntry
//  objects, queues them, and flushes to backend.
// ─────────────────────────────────────────────

import {
  ConsolePatchConfig,
  ConsoleMethod,
  LogEntry,
  LogLevel,
  PatchState,
} from './types';
import { resolveSessionId } from './session';
import { serializeArg, captureStack } from './serializer';
import { sendBatch, sendBeaconFallback } from './transport';

// ── Constants ─────────────────────────────────────────────────────────────────

/** All console methods we know about, in declaration order */
const ALL_METHODS: ConsoleMethod[] = [
  'assert', 'clear', 'count', 'countReset', 'debug', 'dir', 'dirxml',
  'error', 'group', 'groupCollapsed', 'groupEnd', 'info', 'log',
  'profile', 'profileEnd', 'table', 'time', 'timeEnd', 'timeLog',
  'timeStamp', 'trace', 'warn',
];

/** Maps a console method name → normalised LogLevel */
const METHOD_TO_LEVEL: Record<ConsoleMethod, LogLevel> = {
  assert: 'error',
  clear: 'log',
  count: 'log',
  countReset: 'log',
  debug: 'debug',
  dir: 'log',
  dirxml: 'log',
  error: 'error',
  group: 'log',
  groupCollapsed: 'log',
  groupEnd: 'log',
  info: 'info',
  log: 'log',
  profile: 'log',
  profileEnd: 'log',
  table: 'log',
  time: 'log',
  timeEnd: 'log',
  timeLog: 'log',
  timeStamp: 'log',
  trace: 'log',
  warn: 'warn',
};

// ── ID generator ──────────────────────────────────────────────────────────────

let _idCounter = 0;
function nextId(): string {
  _idCounter += 1;
  return Date.now() + '-' + _idCounter;
}

// ── Singleton state ───────────────────────────────────────────────────────────

const state: PatchState = {
  installed: false,
  sessionId: '',
  queue: [],
  flushTimer: null,
  counters: {},
  timers: {},
  groupDepth: 0,
  originalMethods: {},
};

// ── Per-method interception logic ─────────────────────────────────────────────

/**
 * Handles method-specific bookkeeping (timers, counters, group depth, assert)
 * and returns an optional partial LogEntry override.
 */
function handleMethodSemantics(
  method: ConsoleMethod,
  args: unknown[]
): Partial<LogEntry> {
  switch (method) {

    case 'assert': {
      // assert(condition, ...data)
      var condition = !!args[0];
      return { assertionPassed: condition };
    }

    case 'count': {
      var countLabel = String(args[0] !== undefined ? args[0] : 'default');
      state.counters[countLabel] = (state.counters[countLabel] || 0) + 1;
      return { counterValue: state.counters[countLabel] };
    }

    case 'countReset': {
      var resetLabel = String(args[0] !== undefined ? args[0] : 'default');
      state.counters[resetLabel] = 0;
      return { counterValue: 0 };
    }

    case 'time': {
      var timeLabel = String(args[0] !== undefined ? args[0] : 'default');
      state.timers[timeLabel] = Date.now();
      return { timerLabel: timeLabel };
    }

    case 'timeLog':
    case 'timeEnd': {
      var teLabel = String(args[0] !== undefined ? args[0] : 'default');
      var start = state.timers[teLabel];
      var elapsed = start !== undefined ? Date.now() - start : -1;
      if (method === 'timeEnd') {
        delete state.timers[teLabel];
      }
      return { timerLabel: teLabel, timerElapsed: elapsed };
    }

    case 'timeStamp': {
      var tsLabel = String(args[0] !== undefined ? args[0] : '');
      return { timerLabel: tsLabel };
    }

    case 'group':
    case 'groupCollapsed': {
      var depth = state.groupDepth;
      state.groupDepth += 1;
      return { groupDepth: depth };
    }

    case 'groupEnd': {
      if (state.groupDepth > 0) state.groupDepth -= 1;
      return { groupDepth: state.groupDepth };
    }

    default:
      return {};
  }
}

// ── Core interception ─────────────────────────────────────────────────────────

function createWrapper(
  method: ConsoleMethod,
  config: ConsolePatchConfig
): (...args: unknown[]) => void {
  var maxLen = config.maxArgLength !== undefined ? config.maxArgLength : 2000;
  var passthrough = config.passthrough !== false;

  return function (...args: unknown[]): void {
    // 1. Passthrough to native console so DevTools still work
    if (passthrough) {
      var native = state.originalMethods[method];
      if (typeof native === 'function') {
        try { native.apply(console, args); } catch (_) { /* ignore */ }
      }
    }

    // 2. For assert, skip capture if assertion passed (matches native behaviour)
    if (method === 'assert' && args[0]) return;

    // 3. Build the entry
    var semantics = handleMethodSemantics(method, args);
    var now = Date.now();
    var serialisedArgs = args.map(function (a) { return serializeArg(a, maxLen); });

    var entry: LogEntry = Object.assign(
      {
        id: nextId(),
        method: method,
        level: METHOD_TO_LEVEL[method],
        timestamp: new Date(now).toISOString(),
        timestampMs: now,
        url: typeof location !== 'undefined' ? location.href : '',
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        sessionId: state.sessionId,
        args: serialisedArgs,
        stack: (method === 'trace' || method === 'error')
          ? captureStack(1)
          : undefined,
        groupDepth: state.groupDepth,
      },
      semantics
    );

    // 4. Enqueue
    state.queue.push(entry);

    // 5. Burst protection
    var maxQueue = config.maxQueueSize !== undefined ? config.maxQueueSize : 50;
    if (state.queue.length >= maxQueue) {
      flushNow(config);
    }
  };
}

// ── Flush ─────────────────────────────────────────────────────────────────────

function flushNow(config: ConsolePatchConfig): void {
  if (state.queue.length === 0) return;
  var batch = state.queue.splice(0);
  sendBatch(batch, config);
}

function scheduleFlush(config: ConsolePatchConfig): void {
  if (state.flushTimer !== null) return;
  var interval = config.flushInterval !== undefined ? config.flushInterval : 2000;
  state.flushTimer = setTimeout(function () {
    state.flushTimer = null;
    flushNow(config);
    scheduleFlush(config);
  }, interval);
}

// ── Page-unload beacon ────────────────────────────────────────────────────────

function installUnloadFlush(config: ConsolePatchConfig): void {
  var endpoint = config.endpoint;
  if (!endpoint) return;

  var handler = function () {
    if (state.queue.length === 0) return;
    var batch = state.queue.splice(0);
    // Try beacon first; fall back to synchronous XHR
    if (!sendBeaconFallback(batch, endpoint as string)) {
      // Best-effort synchronous XHR (deprecated but still works)
      try {
        var xhr = new XMLHttpRequest();
        xhr.open('POST', endpoint as string, false /* sync */);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.send(JSON.stringify({ logs: batch }));
      } catch (_) { /* nothing we can do */ }
    }
  };

  if (typeof addEventListener !== 'undefined') {
    addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') handler();
    });
    addEventListener('pagehide', handler);
    // Older browsers
    addEventListener('beforeunload', handler);
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Install the console polyfill / interceptor.
 *
 * Safe to call multiple times — subsequent calls are no-ops.
 */
export function install(userConfig?: Partial<ConsolePatchConfig>): void {
  if (state.installed) return;

  var config: ConsolePatchConfig = Object.assign(
    {
      endpoint: '/api/console-logs',
      methods: ALL_METHODS,
      passthrough: true,
      flushInterval: 2000,
      maxQueueSize: 50,
      sessionKey: '__cpoly_sid',
      storageType: 'localStorage',
      maxArgLength: 2000,
    },
    userConfig || {}
  );

  // Resolve session-id
  state.sessionId = resolveSessionId(config);

  var methodsToWrap = config.methods || ALL_METHODS;

  for (var i = 0; i < methodsToWrap.length; i++) {
    var method = methodsToWrap[i];
    var original = (console as unknown as Record<string, unknown>)[method];

    // Backward compatibility — only wrap if the method actually exists
    // OR install a no-op polyfill so callers don't get errors.
    if (typeof original === 'function') {
      state.originalMethods[method] = original as (...args: unknown[]) => void;
    } else {
      // Polyfill missing method with a no-op that still captures
      state.originalMethods[method] = function () { /* noop */ };
    }

    (console as unknown as Record<string, unknown>)[method] = createWrapper(method, config);
  }

  scheduleFlush(config);
  installUnloadFlush(config);

  state.installed = true;
}

/**
 * Remove all patches and restore the original console methods.
 * Flushes any pending entries first.
 */
export function uninstall(config?: Partial<ConsolePatchConfig>): void {
  if (!state.installed) return;

  // Final flush
  if (config) flushNow(config as ConsolePatchConfig);

  for (var method in state.originalMethods) {
    if (Object.prototype.hasOwnProperty.call(state.originalMethods, method)) {
      var orig = state.originalMethods[method as ConsoleMethod];
      if (orig !== undefined) {
        (console as unknown as Record<string, unknown>)[method] = orig;
      }
    }
  }

  state.originalMethods = {};
  state.installed = false;

  if (state.flushTimer !== null) {
    clearTimeout(state.flushTimer);
    state.flushTimer = null;
  }
}

/**
 * Force an immediate flush of all queued entries.
 * Useful for testing or before navigating away manually.
 */
export function flush(config: Partial<ConsolePatchConfig>): void {
  flushNow(config as ConsolePatchConfig);
}

/** Returns a snapshot of the current in-memory queue (non-destructive). */
export function getQueue(): LogEntry[] {
  return state.queue.slice();
}

/** Returns true if the polyfill is currently active. */
export function isInstalled(): boolean {
  return state.installed;
}
