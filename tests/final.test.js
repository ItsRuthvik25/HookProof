import { test, before, after } from 'node:test'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { createApp } from '../server/app.js'
import { database } from '../server/database.js'
import { detect } from '../server/analytics.js'
import { mask, safeBody } from '../server/privacy.js'

let store, app, origin, receiver
const forwarded = []
before(async () => {
  store = await database(undefined, true)
  receiver = createServer(async (req, res) => {
    const parts = []
    for await (const chunk of req) parts.push(chunk)
    forwarded.push(Buffer.concat(parts).toString())
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end('{"success":true,"token":"external-response"}')
  })
  receiver.listen(0, '127.0.0.1')
  await once(receiver, 'listening')
  app = await createApp(store, {
    worker: false,
    targets: new Map([['Local', 'http://127.0.0.1:' + receiver.address().port]]),
  })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  origin = 'http://127.0.0.1:' + app.server.address().port
})
after(async () => {
  await app?.close()
  await store?.close()
  receiver?.close()
})
async function api(path, value, method = value ? 'POST' : 'GET', expected) {
  const req = await fetch(origin + '/api/' + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: value ? JSON.stringify(value) : undefined,
  })
  const data = req.status === 204 ? undefined : await req.json()
  if (expected) assert.equal(req.status, expected, path + ' ' + JSON.stringify(data))
  else assert.ok(req.ok, path + ' ' + JSON.stringify(data))
  return data
}
async function create(slug, extra = {}) {
  return api('endpoints', { slug, name: slug, threshold: 10, retries: 0, ...extra })
}
const request = (ep, code = 200) => ({
  endpointId: ep._id,
  type: 'ticket.updated',
  eventId: randomUUID(),
  payload: { order: 234 },
  headers: { 'X-Test-Example': 'test' },
  delay: 1,
  code,
})
async function deliver(data) {
  const { id } = await api('playground', data, 'POST', 202)
  assert.equal(await app.engine.processOne(id), true)
  return api('events/' + id)
}
test('Playground isolates the receiver, validates inputs and records duplicate traces', async () => {
  const ep = await create('isolated', { target: 'Local' })
  const draft = request(ep)
  for (const bad of [
    { url: origin },
    { headers: { authorization: 'unsafe' } },
    { headers: { 'X-Test-Info': 'line\nbreak' } },
    { delay: 4500 },
    { payload: [] },
    { code: 302 },
  ]) {
    await api('playground', { ...draft, ...bad }, 'POST', 400)
  }
  await api('playground', { ...draft, payload: { text: 'a'.repeat(66000) } }, 'POST', 413)
  const original = await deliver(draft)
  assert.equal(original.mode, 'demo')
  assert.equal(original.target, 'Sandbox')
  assert.equal(forwarded.length, 0)
  assert.deepEqual(JSON.parse(original.attempts[0].body).testHeaders, ['x-test-example'])
  assert.deepEqual(
    original.trace.map((s) => s.kind),
    ['receive', 'validate', 'dedupe', 'queue', 'send', 'delivered']
  )
  assert.ok(original.trace.every((s, i, steps) => !i || s.at >= steps[i - 1].at))
  const repeat = await api('playground', draft, 'POST', 200)
  assert.equal(repeat.originalId, original._id)
  const flow = await api('flow?mode=demo')
  assert.equal(flow.items.find((t) => t._id === repeat.id).trace.at(-1).kind, 'duplicate')
  assert.equal((await api('flow')).items.length, 0)
  assert.ok(flow.items.every((t) => !('body' in t)))
})
test('Masked templates, request history and responses protect common sensitive values', async () => {
  const draft = request(await create('privacy'))
  draft.payload = {
    customer: [
      {
        email: 'test@example.org',
        password: 'sensitive',
        api_key: 'sensitive',
        profile: 'Bearer value',
        amount: 434,
      },
    ],
  }
  draft.headers = { 'X-Test-Token': 'sensitive' }
  const preview = await api('playground/preview', draft)
  assert.doesNotMatch(JSON.stringify(preview), /sensitive|test@example.org/)
  assert.equal(await store.events.countDocuments({ eventId: draft.eventId }), 0)
  const saved = await api('templates', { name: 'Support', request: draft })
  assert.equal(saved.request.payload.customer[0].email, '[redacted]')
  assert.equal(saved.request.payload.customer[0].amount, 434)
  assert.ok(!JSON.stringify(await api('templates')).includes('sensitive'))
  const result = await deliver(draft)
  assert.equal(result.testHeaders['X-Test-Token'], '[redacted]')
  assert.ok(!JSON.stringify(await api('playground')).includes('sensitive'))
  await api('templates/' + saved._id, null, 'DELETE', 204)
  assert.equal((await api('templates')).items.length, 0)
  assert.equal(mask({ phone: '123' }).phone, '[redacted]')
  assert.doesNotMatch(safeBody('arbitrary response containing secret'), /secret/)
})
test('Live API masks the inspector and comparison without changing bytes sent on replay', async () => {
  const ep = await create('exact-bytes', { target: 'Local' })
  const { secret } = await api('endpoints/' + ep._id + '/secret')
  const body = '{ "email": "private@example.org", "apiKey": "original-value", "amount": 5 }'
  async function send() {
    const res = await fetch(origin + '/hooks/' + ep.slug, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hookproof-secret': secret,
        'x-event-id': randomUUID(),
      },
      body,
    })
    assert.equal(res.status, 202)
    const { id } = await res.json()
    await app.engine.processOne(id)
    return id
  }
  const id = await send()
  const details = await api('events/' + id)
  assert.equal(JSON.parse(details.body).apiKey, '[redacted]')
  assert.doesNotMatch(JSON.stringify(details), /private@|original-value|external-response/)
  await api('events/' + id + '/replay', {})
  await app.engine.processOne(id)
  assert.deepEqual(forwarded, [body, body])
  const next = await send()
  const previous = (await api('events/' + next + '/reference')).previous
  assert.equal(previous._id, id)
  assert.equal(JSON.parse(previous.body).email, '[redacted]')
  assert.ok(!(await api('events')).items.some((e) => e.body || e.attempts))
  assert.ok(!JSON.stringify(await api('audit')).includes(secret))
})
test('Terminal failures group and escalate, then a confirmed recovery permits documented closure', async () => {
  const ep = await create('grouped')
  const items = []
  for (const severity of ['Medium', 'High', 'Critical']) {
    items.push(await deliver(request(ep, 400)))
    const cases = (await api('incidents?mode=demo')).items.filter((i) => i.endpointId === ep._id)
    assert.equal(cases.length, 1)
    assert.equal(cases[0].severity, severity)
    assert.equal(cases[0].receipts.length, items.length)
  }
  const incidentId = items[0].incidentId
  const path = 'incidents/' + incidentId
  assert.equal((await api('incidents')).items.length, 0)
  const summary = await api('summary?mode=demo')
  assert.ok(summary.deadCount >= 3 && summary.activeIncidents >= 1)
  assert.equal(typeof summary.latency, 'number')
  assert.equal(typeof summary.previous.total, 'number')
  await api(path, { state: 'Investigating', message: 'Tracking receiver' }, 'PATCH')
  await api(path, { state: 'Resolved', message: ' ' }, 'PATCH', 400)
  await api('events/' + items[0]._id + '/replay', {})
  await app.engine.processOne(items[0]._id)
  const cases = await api('incidents?mode=demo')
  assert.equal(cases.items.find((i) => i._id === incidentId).state, 'Monitoring')
  const result = await api(path, { state: 'Resolved', message: 'Verified replay' }, 'PATCH')
  assert.equal(result.active, false)
  assert.ok((await api('incidents?mode=demo')).mttr >= 0)
  await api(path, { state: 'Resolved', message: 'again' }, 'PATCH', 409)
  const audit = (await api('audit')).items
  assert.ok(audit.some((i) => i.action === 'Incident · Resolved'))
  assert.ok(audit.some((i) => i.action === 'Recovery observed'))
})
test('Quarantine and archive block manual, scheduled and batch replays until released', async () => {
  const e = await deliver(request(await create('isolated-queue'), 422))
  const path = 'dead/' + e._id
  const review = (state) =>
    api(path, { state, priority: 'High', message: 'Contact support@example.org' }, 'PATCH', 204)
  for (const state of ['Quarantined', 'Archived']) {
    await review(state)
    await api('events/' + e._id + '/replay', {}, 'POST', 409)
    await api(path + '/schedule', { minutes: 5 }, 'POST', 409)
    assert.deepEqual((await api('bulk-replay', { mode: 'demo', ids: [e._id] })).skipped, [e._id])
  }
  await review('Waiting')
  assert.equal((await api('dead?mode=demo')).items[0].dead.note, 'Contact [email]')
  await api(path + '/schedule', { minutes: 0 }, 'POST', 400)
  const scheduled = await api(path + '/schedule', { minutes: 2 }, 'POST', 202)
  assert.ok(+new Date(scheduled.due) > Date.now() + 100000)
  assert.equal((await api('dead?mode=demo&state=Scheduled')).total, 1)
  assert.equal(await app.engine.processOne(e._id), false)
  await store.events.updateOne({ _id: e._id }, { $set: { due: new Date(0) } })
  await app.engine.processOne(e._id)
  const recovered = await api('events/' + e._id)
  assert.equal(recovered.dead.state, 'Recovered')
  assert.equal(recovered.attempts.length, 2)
  assert.equal(recovered.trace.at(-1).kind, 'delivered')
  assert.ok((await api('dead?mode=demo&state=Recovered')).items.some((r) => r._id === e._id))
})
test('Only a terminal retry failure creates an incident and dead letter', async () => {
  const ep = await create('retry-test', { retries: 1 })
  const first = await deliver(request(ep, 503))
  assert.equal(first.status, 'queued')
  assert.equal(first.trace.at(-1).kind, 'retry')
  assert.equal(first.dead, undefined)
  assert.equal(await store.incidents.countDocuments({ endpointId: ep._id }), 0)
  await store.events.updateOne({ _id: first._id }, { $set: { due: new Date(0) } })
  await app.engine.processOne(first._id)
  const last = await api('events/' + first._id)
  assert.equal(last.dead.exhausted, true)
  assert.equal(last.attempts.length, 2)
  assert.ok(last.incidentId)
})
test('Anomalies require enough history and exceed both statistical and practical thresholds', async () => {
  const bins = Array.from({ length: 12 }, () => ({ total: 10, failure: 0, duplicate: 0, latency: 50 }))
  const spike = { total: 18, failure: 30, duplicate: 42, latency: 230 }
  assert.ok(detect([...bins, spike]).every((m) => m.flagged))
  assert.ok(detect([...bins.slice(0, 5), spike]).every((m) => !m.flagged && m.baseline === null))
  assert.ok(
    detect([...bins, { total: 16, failure: 15, duplicate: 12, latency: 195 }]).every((m) => !m.flagged)
  )
  assert.ok(!detect([...bins.slice(0, 11), { total: 100 }, spike])[0].flagged)
  const ep = await create('baseline')
  const now = Date.now()
  await store.events.insertMany(
    Array.from({ length: 21 }, (_, i) => ({
      _id: randomUUID(),
      endpointId: ep._id,
      slug: ep.slug,
      mode: 'demo',
      received: new Date(now - 90000 - (i < 12 ? i + 1 : 0) * 300000),
      status: 'delivered',
      duration: 50,
    }))
  )
  const metrics = (await api('anomalies?mode=demo')).items.filter((s) => s.endpointId === ep._id)
  assert.equal(metrics.length, 4)
  assert.equal(metrics.find((m) => m.key === 'total').flagged, true)
  assert.ok(!(await api('anomalies')).items.some((s) => s.endpointId === ep._id))
})

test('Local probe refuses an external destination and does not send the sample onward', async () => {
  const ep = await create('probe-refusal', { target: 'Local' })
  const { secret } = await api('endpoints/' + ep._id + '/secret')
  const before = forwarded.length
  const res = await fetch(origin + '/hooks/' + ep.slug, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-hookproof-secret': secret,
      'x-hookproof-require-sandbox': '1',
    },
    body: '{"id":"test-probe"}',
  })
  assert.equal(res.status, 409)
  assert.equal(await store.events.countDocuments({ endpointId: ep._id }), 0)
  assert.equal(forwarded.length, before)
})
