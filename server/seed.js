import { randomUUID } from 'node:crypto'
import { token } from './validation.js'

const samples = [
  ['Stripe', 'payments', 'payment_intent.succeeded', 'invoice.paid'],
  ['GitHub', 'github', 'push', 'pull_request.opened'],
  ['Shopify', 'orders', 'orders.create', 'orders.fulfilled'],
  ['Slack', 'notifications', 'message.created', 'channel.created'],
  ['Linear', 'issues', 'issue.updated', 'issue.created'],
]

export async function seed(store) {
  if (await store.endpoints.findOne({})) return
  const now = Date.now()
  const endpoints = samples.map(([name, slug]) => ({
    _id: randomUUID(),
    name,
    slug,
    provider: slug === 'github' ? 'github' : 'generic',
    target: 'Sandbox',
    secret: token(),
    enabled: true,
    retries: 2,
    created: new Date(now - 8 * 86400000),
  }))
  await store.endpoints.insertMany(endpoints)
  let state = 3
  const rand = () => (state = (state * 16807) % 2147483647) / 2147483647
  const history = []
  const volumes = [
    44, 38, 62, 54, 82, 58, 31, 38, 72, 96, 61, 67, 104, 128, 86, 72, 93, 65, 78, 110, 147, 100, 85, 111,
  ]
  const recent = [0, 1, 2, 0, 3, 4, 1, 2]
  const ages = [8, 32, 65, 127, 182, 229, 252, 296]
  const latest = [
    'delivered',
    'delivered',
    'failed',
    'duplicate',
    'delivered',
    'delivered',
    'failed',
    'delivered',
  ]
  const last = new Map()
  for (let h = 167; h >= 0; h--) {
    const count = Math.round(volumes[23 - (h % 24)] * (h < 24 ? 1 : 0.48 + rand() * 0.64))
    for (let i = count - 1; i >= 0; i--) {
      const fresh = h === 0 && i < recent.length
      const n = fresh ? recent[i] : Math.floor(rand() * samples.length)
      const ep = endpoints[n]
      const age = fresh ? ages[i] : h * 3600 + ((i + rand()) * 3600) / count + (h === 0 ? 60 : 0)
      const received = new Date(now - age * 1000)
      const p = rand()
      const status = fresh
        ? latest[i]
        : p < 0.035 && last.has(n)
          ? 'duplicate'
          : p < 0.086
            ? 'failed'
            : 'delivered'
      const duplicate = status === 'duplicate'
      const failed = status === 'failed'
      const prev = last.get(n)
      const eventId = duplicate ? prev.eventId : 'evt_' + randomUUID().replaceAll('-', '').slice(0, 16)
      const type = duplicate ? prev.type : samples[n][fresh || rand() > 0.5 ? 2 : 3]
      const body = duplicate
        ? prev.body
        : JSON.stringify({
            id: eventId,
            type,
            data: [
              { amount: 249900, currency: 'inr', order: 'ORD-8102' },
              { repository: 'acme/storefront', ref: 'refs/heads/main' },
              { order_id: 8102, currency: 'INR', total: '2499.00' },
              { channel: 'engineering', text: 'Build finished' },
              { issue: 'HP-32', state: 'In progress' },
            ][n],
          })
      const duration = duplicate ? null : Math.round(rand() * 153 + 34)
      const code = duplicate ? null : failed ? 503 : 200
      const e = {
        _id: randomUUID(),
        endpointId: ep._id,
        slug: ep.slug,
        source: ep.name,
        target: 'Sandbox',
        retries: 2,
        scenario: 'sample',
        mode: 'demo',
        eventId,
        type,
        body,
        received,
        original: !duplicate,
        ...(duplicate && { originalId: prev._id }),
        status,
        due: null,
        code,
        duration,
        replays: 0,
        runAttempt: duplicate ? 0 : 1,
        attempts: duplicate
          ? []
          : [
              {
                at: received,
                run: 0,
                number: 1,
                code,
                duration,
                body: failed ? '{"error":"Service unavailable"}' : '{"accepted":true}',
              },
            ],
      }
      history.push(e)
      if (e.original) last.set(n, e)
    }
  }
  await store.events.insertMany(history)
}
