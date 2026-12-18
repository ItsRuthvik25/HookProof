const advice = {
  400: ['Invalid request', 'Check required fields and data types against a successful payload.'],
  401: [
    'Credentials rejected',
    'Check the destination credentials. Never copy an incoming secret into the payload.',
  ],
  403: ['Access denied', 'Review the permissions of the receiving service.'],
  404: ['Route unavailable', 'Verify the destination URL and route on the receiving service.'],
  408: ['Request timed out', 'Check processing time and whether the receiver already applied this event.'],
  409: ['Conflicting update', 'Check whether the receiver has already used this idempotency key.'],
  413: ['Payload too large', 'Review request size limits on the destination and its proxy.'],
  415: ['Unexpected media type', 'Verify that the receiver accepts application/json.'],
  422: ['Validation failed', 'Compare the payload schema with the most recent successful delivery.'],
  429: ['Rate limited', 'Reduce the send rate and increase the delay between retries.'],
  500: ['Server error', 'Check destination logs for this event ID and timestamp.'],
  502: ['Gateway error', 'Inspect the gateway and its upstream connection.'],
  503: ['Service unavailable', 'Check receiver availability before replaying.'],
  504: ['Gateway timeout', 'Check upstream latency and the delivery outcome before replaying.'],
}
export function diagnose(event) {
  const last = event.attempts.at(-1)
  if (!last || !['failed', 'queued'].includes(event.status)) return null
  const code = last.code
  const [title, action] =
    advice[code] ||
    (!code
      ? [
          last.body || 'Network error',
          'Check the destination setting and connectivity. Confirm that no side effect occurred before retrying.',
        ]
      : code >= 500
        ? ['Server error', 'Review destination service health.']
        : code >= 400
          ? ['Request rejected', 'Check the response for validation errors.']
          : ['Unexpected redirect', 'Use the final HTTPS destination. Redirects are disabled.'])
  return { title, action, level: !code || code >= 500 ? 'High' : 'Medium' }
}

const kind = (v) =>
  v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v
// Compare parsed JSON recursively. Paths use JSON Pointer escaping, including for array indices.
export function differences(left, right) {
  const rows = []
  let truncated = false
  function visit(a, b, path, depth) {
    if (rows.length >= 500 || depth > 64) {
      truncated = true
      return
    }
    if (a === b) return
    const before = kind(a),
      after = kind(b)
    if (before === after && ['array', 'object'].includes(before)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (rows.length >= 500) {
          truncated = true
          break
        }
        visit(
          Object.hasOwn(a, key) ? a[key] : undefined,
          Object.hasOwn(b, key) ? b[key] : undefined,
          path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1'),
          depth + 1
        )
      }
      return
    }
    const change =
      a === undefined ? 'Added' : b === undefined ? 'Removed' : before !== after ? 'Type changed' : 'Modified'
    const show = (v) =>
      v === undefined ? '—' : typeof v === 'object' && v !== null ? '[' + kind(v) + ']' : JSON.stringify(v)
    rows.push({ path: path || '/', change, before: show(a), after: show(b), types: before + ' → ' + after })
  }
  visit(left, right, '', 0)
  return { rows, truncated }
}
