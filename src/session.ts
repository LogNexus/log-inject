// ─────────────────────────────────────────────
//  log-inject — session.ts
//  Generates and persists a unique session-id
//  via localStorage or a non-tracking cookie.
// ─────────────────────────────────────────────

import { ConsolePatchConfig } from './types';

/** Simple UUID-v4 that works in ES5+ without crypto.randomUUID() */
function generateId(): string {
  var template = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx';
  return template.replace(/[xy]/g, function (c) {
    var r = (Math.random() * 16) | 0;
    var v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ── localStorage helpers ──────────────────────────────────────────────────────

function lsGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch (_) {
    return null;
  }
}

function lsSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch (_) {
    /* quota exceeded or private mode — silently ignore */
  }
}

// ── Cookie helpers ────────────────────────────────────────────────────────────

function cookieGet(name: string): string | null {
  try {
    if (typeof document === 'undefined') return null;
    var pairs = document.cookie.split(';');
    for (var i = 0; i < pairs.length; i++) {
      var pair = pairs[i].trim().split('=');
      if (pair[0] === name) {
        return decodeURIComponent(pair[1] || '');
      }
    }
  } catch (_) {
    /* no cookie access */
  }
  return null;
}

function cookieSet(
  name: string,
  value: string,
  maxAgeDays: number,
  sameSite: string,
  secure: boolean
): void {
  try {
    if (typeof document === 'undefined') return;
    var maxAge = maxAgeDays * 24 * 60 * 60;
    var parts = [
      name + '=' + encodeURIComponent(value),
      'Max-Age=' + maxAge,
      'SameSite=' + sameSite,
      'Path=/',
    ];
    if (secure) parts.push('Secure');
    document.cookie = parts.join('; ');
  } catch (_) {
    /* silently ignore */
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Resolves the session-id for this browser session.
 * Creates a new one and persists it if none is found.
 */
export function resolveSessionId(config: ConsolePatchConfig): string {
  var key = config.sessionKey || '__cpoly_sid';
  var storageType = config.storageType || 'localStorage';

  var existing: string | null = null;

  if (storageType === 'localStorage') {
    existing = lsGet(key);
  } else if (storageType === 'cookie') {
    existing = cookieGet(key);
  }
  // 'none' → always generate ephemeral id (not persisted)

  if (existing && existing.length > 0) {
    return existing;
  }

  var id = generateId();

  if (storageType === 'localStorage') {
    lsSet(key, id);
  } else if (storageType === 'cookie') {
    var opts = config.cookieOptions || {};
    cookieSet(
      key,
      id,
      opts.maxAgeDays !== undefined ? opts.maxAgeDays : 365,
      opts.sameSite || 'Strict',
      opts.secure || false
    );
  }

  return id;
}
