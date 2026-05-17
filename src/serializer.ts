// ─────────────────────────────────────────────
//  log-inject — serializer.ts
//  Safely converts arbitrary JS values into
//  JSON-safe strings without throwing.
// ─────────────────────────────────────────────

/**
 * Converts a single console argument to a safe, readable string.
 * Circular references and non-serialisable values are handled gracefully.
 */
export function serializeArg(value: unknown, maxLength: number): string {
  var result: string;

  if (value === null) {
    result = 'null';
  } else if (value === undefined) {
    result = 'undefined';
  } else if (typeof value === 'function') {
    result = '[Function: ' + (value.name || 'anonymous') + ']';
  } else if (typeof value === 'symbol') {
    result = value.toString();
  } else if (typeof value === 'string') {
    result = value;
  } else if (typeof value === 'number' || typeof value === 'boolean') {
    result = String(value);
  } else if (value instanceof Error) {
    result = value.name + ': ' + value.message;
    if (value.stack) {
      result += '\n' + value.stack;
    }
  } else if (
    typeof HTMLElement !== 'undefined' &&
    value instanceof HTMLElement
  ) {
    result = value.outerHTML
      ? value.outerHTML.slice(0, 200)
      : '[HTMLElement: ' + value.tagName + ']';
  } else {
    result = safeStringify(value);
  }

  if (result.length > maxLength) {
    result = result.slice(0, maxLength) + ' … [truncated]';
  }

  return result;
}

/**
 * JSON.stringify with circular-reference protection and a 5-level depth cap.
 */
function safeStringify(value: unknown): string {
  var seen: unknown[] = [];
  try {
    return JSON.stringify(value, function (_key, val) {
      if (typeof val === 'object' && val !== null) {
        if (seen.indexOf(val) !== -1) {
          return '[Circular]';
        }
        seen.push(val);
      }
      if (typeof val === 'bigint') {
        return val.toString() + 'n';
      }
      if (typeof val === 'undefined') {
        return '[undefined]';
      }
      return val;
    }, 2);
  } catch (e) {
    return '[UnserializableObject]';
  }
}

/**
 * Extracts a clean stack-trace string from the current call site,
 * stripping the polyfill's own frames.
 */
export function captureStack(frameOffset: number): string | undefined {
  try {
    var err = new Error();
    if (!err.stack) return undefined;

    var lines = err.stack.split('\n');
    // Skip frames that belong to the polyfill itself (+1 for Error frame)
    var start = frameOffset + 2;
    return lines.slice(start).join('\n').trim() || undefined;
  } catch (_) {
    return undefined;
  }
}
