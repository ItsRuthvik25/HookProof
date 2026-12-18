import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { identifier, jsonBody, modeSchema, problem } from './validation.js'
import { mask, maskText, safeEvent } from './privacy.js'
import { audit } from './incident.js'
import { anomalies } from './analytics.js'

const custom = z
  .record(
    z.string().regex(/^x-test-[a-z0-9-]{1,36}$/i, 'Use X-Test- header names.'),
    z.string().regex(/^[ -~]{0,160}$/)
  )
  .refine((h) => Object.keys(h).length <= 8, 'Up to eight custom headers.')
const input = z.strictObject({
  endpointId: z.string().uuid(),
  eventId: identifier,
  type: identifier,
  payload: jsonBody,
  headers: custom.default({}),
  code: z
    .union([z.literal(200), z.literal(201), z.literal(202), z.number().int().min(400).max(599)])
    .default(200),
  delay: z.number().int().min(0).max(2500).default(100),
})
const filter = (req) => ({ mode: modeSchema.default('live').parse(req.query.mode) })
const note = z.string().trim().max(500).transform(maskText)
const limit = z.coerce.number().int().min(1).max(10000).default(1)

export function operatorAudit(store, writes) {
  return (req, res, next) => {
    const rule = [
      ['POST', /^\/login$/, 'Sign in'],
      ['POST', /^\/logout$/, 'Sign out'],
      ['POST', /^\/endpoints$/, 'Endpoint created'],
      ['PUT', /^\/endpoints\//, 'Endpoint edited'],
      ['DELETE', /^\/endpoints\//, 'Endpoint archived'],
      ['GET', /^\/endpoints\/.+\/secret$/, 'Secret viewed'],
      ['POST', /^\/endpoints\/.+\/rotate$/, 'Secret rotated'],
      ['POST', /^\/simulate$/, 'Simulation started'],
      ['POST', /^\/templates$/, 'Template saved'],
      ['DELETE', /^\/templates\//, 'Template deleted'],
    ].find(([method, pattern]) => req.method === method && pattern.test(req.path))
    if (rule) {
      const path = req.path
      res.once('finish', () => {
        if (res.statusCode < 300 || path === '/login') {
          const job = audit(
            store,
            res.statusCode >= 400 ? 'Sign-in rejected' : rule[2],
            path === '/endpoints' ? String(req.body?.slug || '') : path.split('/')[2] || 'Workspace',
            path === '/simulate' || path.startsWith('/templates') ? 'demo' : 'workspace'
          )
            .catch(() => console.error('Audit write failed'))
            .finally(() => writes.delete(job))
          writes.add(job)
        }
      })
    }
    next()
  }
}

export function toolsApi(api, store, engine, emit) {
  const { events, incidents, templates, endpoints } = store
  api.get('/anomalies', async (req, res) => res.json({ items: await anomalies(store, filter(req).mode) }))
  api.get('/audit', async (req, res) => {
    const page = limit.parse(req.query.page)
    const [items, total] = await Promise.all([
      store.audit
        .find()
        .sort({ at: -1, _id: -1 })
        .skip(25 * (page - 1))
        .limit(25)
        .toArray(),
      store.audit.countDocuments(),
    ])
    res.json({ items, total })
  })
  api.get('/flow', async (req, res) => {
    const match = { ...filter(req), 'trace.0': { $exists: true }, updated: { $exists: true } }
    const pin = z.string().uuid().optional().parse(req.query.pin)
    const projection = {
      source: 1,
      type: 1,
      slug: 1,
      target: 1,
      eventId: 1,
      received: 1,
      updated: 1,
      status: 1,
      code: 1,
      duration: 1,
      trace: 1,
      mode: 1,
      scenario: 1,
    }
    const rows = await events.find(match, { projection }).sort({ updated: -1, _id: -1 }).limit(16).toArray()
    if (pin && !rows.some((r) => r._id === pin)) {
      const extra = await events.findOne({ ...match, _id: pin }, { projection })
      if (extra) rows.unshift(extra)
    }
    res.json({ items: rows })
  })
  api.get('/incidents', async (req, res) => {
    const match = filter(req)
    const view = z.enum(['open', 'resolved', 'all']).default('all').parse(req.query.view)
    const page = limit.parse(req.query.page)
    const query = view === 'all' ? match : { ...match, active: view === 'open' }
    const [items, total, open, closed] = await Promise.all([
      incidents
        .find(query)
        .sort({ active: -1, updated: -1, _id: -1 })
        .skip(20 * (page - 1))
        .limit(20)
        .toArray(),
      incidents.countDocuments(query),
      incidents.countDocuments({ ...match, active: true }),
      incidents
        .aggregate([
          { $match: { ...match, active: false } },
          { $group: { _id: null, avg: { $avg: { $subtract: ['$closed', '$opened'] } } } },
        ])
        .toArray(),
    ])
    res.json({ items, total, open, mttr: closed[0]?.avg ?? null })
  })
  api.patch('/incidents/:id', async (req, res) => {
    const { state, message } = z
      .strictObject({
        state: z.enum(['Investigating', 'Identified', 'Monitoring', 'Resolved']),
        message: note,
      })
      .parse(req.body)
    if (state === 'Resolved' && !message) throw problem(400, 'Add a resolution note.')
    const now = new Date()
    const result = await incidents.findOneAndUpdate(
      { _id: req.params.id, active: true },
      {
        $set: { updated: now, state, ...(state === 'Resolved' ? { closed: now, active: false } : {}) },
        $push: { notes: { $each: [{ at: now, state, message }], $slice: -50 } },
      },
      { returnDocument: 'after' }
    )
    if (!result) throw problem(409, 'This incident has already been closed or is missing.')
    await audit(store, 'Incident · ' + state, result._id, result.mode)
    emit()
    res.json(result)
  })
  api.get('/dead', async (req, res) => {
    const state = z
      .enum(['Waiting', 'Quarantined', 'Archived', 'Scheduled', 'Recovered'])
      .parse(req.query.state || 'Waiting')
    const match = {
      ...filter(req),
      'dead.state': state,
      status: state === 'Scheduled' ? 'queued' : state === 'Recovered' ? 'delivered' : 'failed',
    }
    const page = limit.parse(req.query.page)
    const [items, total] = await Promise.all([
      events
        .find(match, {
          projection: {
            dead: 1,
            source: 1,
            slug: 1,
            target: 1,
            type: 1,
            mode: 1,
            eventId: 1,
            code: 1,
            due: 1,
            runAttempt: 1,
          },
        })
        .sort({ 'dead.priority': 1, 'dead.at': -1, _id: -1 })
        .skip((page - 1) * 20)
        .limit(20)
        .toArray(),
      events.countDocuments(match),
    ])
    res.json({ items, total })
  })
  api.patch('/dead/:id', async (req, res) => {
    const { state, priority, message } = z
      .strictObject({
        state: z.enum(['Waiting', 'Quarantined', 'Archived']),
        priority: z.enum(['High', 'Normal']),
        message: note,
      })
      .parse(req.body)
    const event = await events.findOneAndUpdate(
      { _id: req.params.id, status: 'failed', dead: { $exists: true } },
      { $set: { 'dead.state': state, 'dead.priority': priority, 'dead.note': message } },
      { returnDocument: 'after' }
    )
    if (!event) throw problem(409, 'This item has left the queue.')
    await audit(store, 'Queue · ' + state, event._id, event.mode)
    emit()
    res.sendStatus(204)
  })
  api.post('/dead/:id/schedule', async (req, res) => {
    const { minutes } = z.strictObject({ minutes: z.number().int().min(1).max(10080) }).parse(req.body)
    const due = new Date(Date.now() + minutes * 60000)
    const e = await engine.replay(req.params.id, { status: 'failed', 'dead.at': { $exists: true } }, due)
    res.status(202).json({ id: e._id, due })
  })
  api.get('/templates', async (req, res) =>
    res.json({ items: await templates.find().sort({ created: -1 }).limit(40).toArray() })
  )
  api.post('/templates', async (req, res) => {
    const { name, request } = z
      .strictObject({ name: z.string().trim().min(1).max(50), request: input })
      .parse(req.body)
    if (Buffer.byteLength(JSON.stringify(request)) > 65536) throw problem(413, 'Keep requests under 64 KiB.')
    const item = {
      _id: randomUUID(),
      name: maskText(name),
      created: new Date(),
      request: { ...request, payload: mask(request.payload), headers: mask(request.headers) },
    }
    await templates.insertOne(item)
    emit()
    res.status(201).json(item)
  })
  api.delete('/templates/:id', async (req, res) => {
    await templates.deleteOne({ _id: req.params.id })
    emit()
    res.sendStatus(204)
  })
  api.get('/playground', async (req, res) => {
    const history = await events
      .find({ mode: 'demo', scenario: 'playground' })
      .sort({ received: -1 })
      .limit(12)
      .toArray()
    res.json({ items: history.map(safeEvent) })
  })
  function draft(req) {
    const value = input.parse(req.body)
    if (Buffer.byteLength(JSON.stringify(value)) > 65536) throw problem(413, 'Keep requests under 64 KiB.')
    return { ...value, payload: mask(value.payload), headers: mask(value.headers) }
  }
  api.post('/playground/preview', (req, res) => res.json(draft(req)))
  api.post('/playground', async (req, res) => {
    const { endpointId, eventId, type, payload, headers, code, delay } = draft(req)
    const ep = await endpoints.findOne({ _id: endpointId, enabled: true, archived: { $ne: true } })
    if (!ep) throw problem(400, 'Choose an active endpoint.')
    const e = await engine.ingest(
      ep,
      {
        eventId,
        type,
        body: JSON.stringify(payload),
        testHeaders: headers,
        testCode: code,
        testDelay: delay,
      },
      'playground'
    )
    await audit(store, 'Playground request', e._id, 'demo')
    res.status(e.original ? 202 : 200).json({ id: e._id, status: e.status, originalId: e.originalId })
  })
}
