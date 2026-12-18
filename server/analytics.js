const windowSize = 5 * 60000
export const metrics = {
  total: ['Traffic', 'events', 6],
  failure: ['Failure rate', '%', 15],
  duplicate: ['Duplicate rate', '%', 15],
  latency: ['Latency', 'ms', 150],
}
// Compare the latest rolling five minutes with twelve preceding equal windows.
// Require six populated reference bins and a minimum practical change for each signal.
export function detect(bins) {
  return Object.entries(metrics).map(([key, [label, unit, floor]]) => {
    const values = bins.map((b) => b?.[key] ?? null)
    const history = values.slice(0, -1).filter(Number.isFinite)
    const enough = history.length >= 6
    const mean = history.reduce((a, b) => a + b, 0) / (history.length || 1)
    const sigma = Math.sqrt(history.reduce((a, b) => a + (b - mean) ** 2, 0) / (history.length || 1))
    const current = values.at(-1)
    const limit = mean + Math.max(3 * sigma, floor)
    return {
      key,
      label,
      unit,
      values,
      baseline: enough ? mean : null,
      current,
      limit: enough ? limit : null,
      flagged: enough && current !== null && current > limit,
      samples: history.length,
    }
  })
}

export async function anomalies(store, mode, now = Date.now()) {
  const start = now - windowSize * 13
  const stats = await store.events
    .aggregate([
      { $match: { mode, received: { $gte: new Date(start), $lte: new Date(now) } } },
      {
        $group: {
          _id: {
            id: '$endpointId',
            slot: { $floor: { $divide: [{ $subtract: ['$received', new Date(start)] }, windowSize] } },
          },
          slug: { $last: '$slug' },
          total: { $sum: 1 },
          latency: { $avg: '$duration' },
          failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
          done: { $sum: { $cond: [{ $in: ['$status', ['failed', 'delivered']] }, 1, 0] } },
          duplicates: { $sum: { $cond: [{ $eq: ['$status', 'duplicate'] }, 1, 0] } },
        },
      },
    ])
    .toArray()
  const rows = new Map()
  for (const b of stats) {
    if (!rows.has(b._id.id))
      rows.set(b._id.id, { endpointId: b._id.id, slug: b.slug, bins: Array(13).fill(null) })
    rows.get(b._id.id).bins[Math.min(12, b._id.slot)] = {
      total: b.total,
      latency: b.done ? b.latency : null,
      failure: b.done ? (b.failed * 100) / b.done : null,
      duplicate: (b.duplicates * 100) / b.total,
    }
  }
  return [...rows.values()]
    .flatMap(({ slug, endpointId, bins }) => detect(bins).map((item) => ({ ...item, slug, endpointId })))
    .sort((a, b) => Number(b.flagged) - Number(a.flagged) || a.slug.localeCompare(b.slug))
}
