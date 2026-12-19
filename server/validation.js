import { z } from 'zod'
import { randomBytes, timingSafeEqual } from 'node:crypto'

export function problem(status, message) {
  return Object.assign(new Error(message), { status })
}
// Never echo the raw setting or a destination URL in startup diagnostics.
export function parseTargets(value) {
  let config
  try {
    config = JSON.parse(value || '{}')
  } catch {
    throw new Error('FORWARD_TARGETS must be a valid JSON object mapping names to HTTPS URLs.')
  }
  if (!config || typeof config !== 'object' || Array.isArray(config))
    throw new Error('FORWARD_TARGETS must be a JSON object mapping names to HTTPS URLs.')
  const targets = new Map(Object.entries(config))
  for (const [name, url] of targets) {
    if (
      !name.trim() ||
      name.length > 64 ||
      name === 'Sandbox' ||
      typeof url !== 'string' ||
      !URL.canParse(url) ||
      new URL(url).protocol !== 'https:'
    )
      throw new Error('Supply named HTTPS URLs in FORWARD_TARGETS. Sandbox is reserved.')
  }
  return targets
}
export const token = () => randomBytes(24).toString('hex')
export function matches(a, b) {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false
  const left = Buffer.from(a),
    right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
export const modeSchema = z.enum(['live', 'demo'])
export const endpoint = z.strictObject({
  provider: z.enum(['generic', 'github']).default('generic'),
  repository: z
    .string()
    .trim()
    .max(160)
    .regex(/^$|^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/, 'Use owner/repository.')
    .default(''),
  threshold: z.number().int().min(1).max(20).default(3),
  cooldown: z.number().int().min(5).max(3600).default(30),
  delay: z.number().int().min(1).max(300).default(2),
  strategy: z.enum(['fixed', 'linear', 'exponential']).default('exponential'),
  timeout: z.number().int().min(1).max(15).default(5),
  maxDelay: z.number().int().min(1).max(3600).default(300),
  retryCodes: z.array(z.number().int().min(400).max(599)).max(30).nullish(),
  name: z.string().trim().min(2).max(48),
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/, 'Use 3–48 lowercase letters, numbers or internal hyphens.'),
  target: z.string().min(1).max(64).default('Sandbox'),
  retries: z.number().int().min(0).max(8).default(2),
  enabled: z.boolean().default(true),
})
export const identifier = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_.:-]{1,120}$/, 'Use up to 120 letters, numbers, dots, colons, dashes or underscores.')
export const jsonBody = z.record(z.string(), z.unknown())
export const simulation = z.strictObject({
  endpointId: z.string().uuid(),
  type: identifier,
  scenario: z.enum(['success', 'duplicate', 'failure', 'transient', 'stale']),
  payload: jsonBody,
})
export const rangeMs = { '1h': 3600000, '24h': 86400000, '7d': 604800000 }
export const filters = z.object({
  mode: modeSchema.default('live'),
  range: z.enum(['1h', '24h', '7d', 'all']).default('all'),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(12),
  status: z.enum(['all', 'delivered', 'failed', 'duplicate', 'queued', 'stale']).default('all'),
  endpointId: z.union([z.string().uuid(), z.literal('all')]).default('all'),
  q: z.string().trim().max(120).default(''),
})
export function normalize(req) {
  const body = jsonBody.parse(req.body)
  const eventId = identifier.parse(req.get('x-event-id') ?? body.id)
  const type = identifier.parse(req.get('x-event-type') ?? body.type ?? 'webhook.received')
  const stream = req.get('x-stream-id'),
    sequence = req.get('x-sequence')
  if (stream === undefined && sequence === undefined) return { eventId, type }
  if (!stream || !/^\d+$/.test(sequence || '') || !Number.isSafeInteger(Number(sequence)))
    throw problem(400, 'Supply both X-Stream-Id and a non-negative integer X-Sequence.')
  return { eventId, type, stream: identifier.parse(stream), sequence: Number(sequence) }
}
