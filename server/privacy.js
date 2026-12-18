// Redact copies at the API boundary. Stored bytes are needed for exact delivery and replay.
const fields = new Set(
  (process.env.MASK_FIELDS || '')
    .split(',')
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean)
)
const sensitive =
  /password|passwd|passphrase|secret|token|apikey|accesskey|privatekey|cookie|authorization|cardnumber|creditcard|debitcard|cvv|cvc|securitycode|accountnumber|aadhaar|ssn|email|phone|mobile|address|signature|credential|^pin$|^otp$/i
export function maskText(text) {
  return text
    .replace(/[\w.+-]{1,120}@[\w.-]+\.[a-z]{2,}/gi, '[email]')
    .replace(/\b(?:Bearer|Basic)\s+[^\s,"]+/gi, '[credential]')
    .replace(/\b(?:\d[ -]?){10,19}\b/g, '[number]')
}
export function mask(value, depth = 0) {
  if (depth > 55) return '[deep value hidden]'
  if (typeof value === 'string') return maskText(value)
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => mask(v, depth + 1))
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      sensitive.test(k.replace(/[^a-z0-9]/gi, '')) || fields.has(k.toLowerCase())
        ? '[redacted]'
        : mask(v, depth + 1),
    ])
  )
}
export function safeBody(body) {
  if (!body) return body
  try {
    return JSON.stringify(mask(JSON.parse(body)))
  } catch {
    // Do not display incomplete JSON or an opaque external response containing a token.
    return /^(?:Connection failed|Destination unavailable|Timed out after \d+ seconds)$/.test(body)
      ? body
      : '[non-JSON or truncated response hidden]'
  }
}
export function safeEvent(e) {
  if (!e) return e
  const { body, attempts, testHeaders, ...rest } = e
  return {
    ...rest,
    body: safeBody(body),
    attempts: attempts?.map((a) => ({ ...a, body: safeBody(a.body) })),
    testHeaders: mask(testHeaders),
  }
}
