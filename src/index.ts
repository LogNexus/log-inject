// ─────────────────────────────────────────────
//  log-inject — index.ts
//  Public barrel — the only file that consumers
//  need to import or inject into a <script> tag.
// ─────────────────────────────────────────────

export type {
  ConsolePatchConfig,
  ConsoleMethod,
  LogEntry,
  LogLevel,
  PatchState,
} from './types';

export {
  install,
  uninstall,
  flush,
  getQueue,
  isInstalled,
} from './patch';

// ── Auto-install via data attributes ─────────────────────────────────────────
//
// When the compiled bundle is injected as a <script> tag with a
// data-endpoint attribute, the polyfill auto-installs so consumers don't
// need to write any JS themselves:
//
//   <script
//     src="/log-inject.js"
//     data-endpoint="/api/console-logs"
//     data-methods="error,warn,log"
//     data-storage="localStorage"
//     data-flush-interval="3000"
//   ></script>
//

import { install as _install } from './patch';
import { ConsolePatchConfig } from './types';

(function autoInstall() {
  if (typeof document === 'undefined') return;

  // Find our own <script> tag — the last one with data-endpoint defined
  var scripts = document.querySelectorAll('script[data-endpoint]');
  if (!scripts || scripts.length === 0) return;

  var tag = scripts[scripts.length - 1] as HTMLElement;
  var endpoint = tag.getAttribute('data-endpoint');
  if (!endpoint) return;

  var rawMethods = tag.getAttribute('data-methods');
  var storage = tag.getAttribute('data-storage') as ConsolePatchConfig['storageType'];
  var flushRaw = tag.getAttribute('data-flush-interval');
  var maxQueueRaw = tag.getAttribute('data-max-queue');
  var maxArgRaw = tag.getAttribute('data-max-arg-length');

  var config: Partial<ConsolePatchConfig> = { endpoint: endpoint };

  if (rawMethods) {
    config.methods = rawMethods.split(',').map(function (m) {
      return m.trim() as import('./types').ConsoleMethod;
    });
  }
  if (storage) config.storageType = storage;
  if (flushRaw) config.flushInterval = parseInt(flushRaw, 10);
  if (maxQueueRaw) config.maxQueueSize = parseInt(maxQueueRaw, 10);
  if (maxArgRaw) config.maxArgLength = parseInt(maxArgRaw, 10);

  _install(config);
})();
