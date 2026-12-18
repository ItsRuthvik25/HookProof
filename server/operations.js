import { safeEvent } from './privacy.js'
import { z } from 'zod'
import { health } from './monitor.js'
import { modeSchema, token, problem } from './validation.js'

export function operations(api, store, engine, emit, mail) {
  const { alerts, events, endpoints } = store
  const scope = (req) => ({ mode: modeSchema.parse(req.query.mode || 'live') })
  api.get('/health', async (req, res) => {
    const { mode } = scope(req)
    res.json({ items: await health(store, mode, req.query.range) })
  })
  api.get('/alerts', async (req, res) => {
    const filter = scope(req)
    const [items, unread] = await Promise.all([
      alerts.find(filter).sort({ created: -1 }).limit(100).toArray(),
      alerts.countDocuments({ ...filter, read: false }),
    ])
    res.json({ items, unread, mail: !!mail })
  })
  api.post('/alerts/read', async (req, res) => {
    await alerts.updateMany({ ...scope(req), read: false }, { $set: { read: true } })
    emit()
    res.sendStatus(204)
  })
  api.post('/endpoints/:id/rotate', async (req, res) => {
    const result = await endpoints.updateOne(
      { _id: req.params.id, archived: { $ne: true } },
      { $set: { secret: token() } }
    )
    if (!result.matchedCount) throw problem(404, 'Endpoint not found.')
    emit()
    res.sendStatus(204)
  })
  api.post('/bulk-replay', async (req, res) => {
    const { mode, ids } = z
      .strictObject({ mode: modeSchema, ids: z.array(z.string().uuid()).min(1).max(50) })
      .parse(req.body)
    const accepted = [],
      skipped = []
    for (const id of new Set(ids)) {
      try {
        await engine.replay(id, { mode, status: 'failed' })
        accepted.push(id)
      } catch (err) {
        if (err.status !== 409) throw err
        skipped.push(id)
      }
    }
    res.status(202).json({ accepted, skipped })
  })
  api.get('/events/:id/reference', async (req, res) => {
    const current = await events.findOne({ _id: req.params.id })
    if (!current) throw problem(404, 'Event not found.')
    const { mode, endpointId, type, received } = current
    const previous = await events.findOne(
      { mode, endpointId, type, received: { $lt: received }, status: 'delivered' },
      { sort: { received: -1 }, projection: { body: 1, received: 1, type: 1, eventId: 1 } }
    )
    res.json({ previous: safeEvent(previous) })
  })
}
