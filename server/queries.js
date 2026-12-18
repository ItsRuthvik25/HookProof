import { filters, rangeMs } from './validation.js'

export async function listEvents(store, query) {
  const { mode, status, endpointId, range, page, size, q } = filters.parse(query)
  const match = mode ? { mode } : {}
  if (rangeMs[range]) match.received = { $gte: new Date(Date.now() - rangeMs[range]) }
  if (status !== 'all') match.status = status
  if (endpointId !== 'all') match.endpointId = endpointId
  if (q) {
    const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    match.$or = ['type', 'source', 'slug', 'eventId', '_id'].map((key) => ({ [key]: pattern }))
  }
  const [items, total] = await Promise.all([
    store.events
      .find(match, { projection: { body: 0, attempts: 0, trace: 0, testHeaders: 0, 'dead.note': 0 } })
      .sort({ received: -1, _id: -1 })
      .skip((page - 1) * size)
      .limit(size)
      .toArray(),
    store.events.countDocuments(match),
  ])
  return { items, total, page, size }
}

export async function summary(store, range, mode) {
  const scope = mode ? { mode } : {}
  const end = Date.now(),
    span = Object.hasOwn(rangeMs, range) ? rangeMs[range] : rangeMs['24h']
  const start = end - span,
    width = span / 24
  const [groups, failed, queued, prior, activeIncidents, deadCount, averages] = await Promise.all([
    store.events
      .aggregate([
        { $match: { ...scope, received: { $gte: new Date(start), $lte: new Date(end) } } },
        {
          $group: {
            _id: {
              status: '$status',
              slot: {
                $floor: {
                  $divide: [{ $subtract: ['$received', new Date(start)] }, width],
                },
              },
            },
            count: { $sum: 1 },
          },
        },
      ])
      .toArray(),
    store.events.countDocuments({ ...scope, status: 'failed' }),
    store.events.countDocuments({ ...scope, status: 'queued' }),
    store.events
      .aggregate([
        { $match: { ...scope, received: { $gte: new Date(start - span), $lt: new Date(start) } } },
        { $group: { _id: '$status', n: { $sum: 1 } } },
      ])
      .toArray(),
    store.incidents.countDocuments({ ...scope, active: true }),
    store.events.countDocuments({
      ...scope,
      status: 'failed',
      'dead.state': { $in: ['Waiting', 'Quarantined'] },
    }),
    store.events
      .aggregate([
        {
          $match: { ...scope, received: { $gte: new Date(start) }, status: { $in: ['failed', 'delivered'] } },
        },
        { $group: { _id: null, avg: { $avg: '$duration' } } },
      ])
      .toArray(),
  ])
  const buckets = Array.from({ length: 24 }, (_, i) => ({
    time: start + i * width,
    total: 0,
    delivered: 0,
    failed: 0,
    duplicate: 0,
    stale: 0,
    queued: 0,
  }))
  for (const {
    _id: { status, slot },
    count,
  } of groups) {
    const bucket = buckets[Math.min(slot, 23)]
    bucket[status] += count
    bucket.total += count
  }
  const previous = Object.fromEntries(prior.map((v) => [v._id, v.n]))
  previous.total = prior.reduce((s, v) => s + v.n, 0)
  return {
    buckets,
    failed,
    queued,
    end,
    previous,
    activeIncidents,
    deadCount,
    latency: averages[0]?.avg ?? null,
  }
}
