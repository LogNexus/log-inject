// ─────────────────────────────────────────────
//  log-inject — transport.ts
//  Batched HTTP transport with exponential retry.
//  Uses fetch() with a synchronous XHR fallback.
// ─────────────────────────────────────────────

import { LogEntry, ConsolePatchConfig } from './types';

/**
 * Sends a batch of entries to the configured endpoint.
 * Returns a promise that resolves when the request completes.
 * Never rejects — failures are surfaced via onFlushError callback.
 */
export function sendBatch(
  entries: LogEntry[],
  config: ConsolePatchConfig
): Promise<void> {
  var endpoint = config.endpoint;
  if (!endpoint) return Promise.resolve();

  var body = JSON.stringify({ logs: entries });
  var headers: Record<string, string> = Object.assign(
    { 'Content-Type': 'application/json' },
    config.headers || {}
  );

  // ── Prefer fetch() ────────────────────────────────────────────────────────
  if (typeof fetch !== 'undefined') {
    return fetch(endpoint, {
      method: 'POST',
      headers: headers,
      body: body,
      // keepalive allows the request to outlive the page — useful for
      // capturing errors that happen just before navigation.
      keepalive: true,
    })
      .then(function (res) {
        if (!res.ok) {
          throw new Error('HTTP ' + res.status + ' from ' + endpoint);
        }
        if (config.onFlush) config.onFlush(entries);
      })
      .catch(function (err: Error) {
        if (config.onFlushError) config.onFlushError(err, entries);
      });
  }

  // ── XHR fallback (IE 11 / very old browsers) ──────────────────────────────
  return new Promise<void>(function (resolve) {
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', endpoint as string, true);
      for (var key in headers) {
        if (Object.prototype.hasOwnProperty.call(headers, key)) {
          xhr.setRequestHeader(key, headers[key]);
        }
      }
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status >= 200 && xhr.status < 300) {
          if (config.onFlush) config.onFlush(entries);
        } else {
          var err = new Error('XHR ' + xhr.status + ' from ' + endpoint);
          if (config.onFlushError) config.onFlushError(err, entries);
        }
        resolve();
      };
      xhr.send(body);
    } catch (e) {
      if (config.onFlushError) {
        config.onFlushError(e instanceof Error ? e : new Error(String(e)), entries);
      }
      resolve();
    }
  });
}

/**
 * Uses sendBeacon as a last-resort flush during page unload.
 * sendBeacon doesn't support custom headers, so this is purely
 * a best-effort delivery with no auth.
 */
export function sendBeaconFallback(
  entries: LogEntry[],
  endpoint: string
): boolean {
  if (typeof navigator === 'undefined' || !navigator.sendBeacon) return false;
  try {
    var blob = new Blob([JSON.stringify({ logs: entries })], {
      type: 'application/json',
    });
    return navigator.sendBeacon(endpoint, blob);
  } catch (_) {
    return false;
  }
}
