import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { io } from 'socket.io-client'
import { database } from '../server/database.js'
import { parseTargets } from '../server/validation.js'
import { createApp } from '../server/app.js'

let store, app, base, ep, secret
async function request(path, method = 'GET', body, headers = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body && JSON.stringify(body),
  })
  const result = response.status === 204 ? null : await response.json()
  return { status: response.status, result, cookie: response.headers.get('set-cookie')?.split(';')[0] }
}
const send = (id, headers = {}) =>
  request(
    '/hooks/billing',
    'POST',
    { id, type: 'payment.received', amount: 100 },
    {
      'X-HookProof-Secret': secret,
      ...headers,
    }
  )
const event = async (id) => (await request('/api/events/' + id)).result
const simulate = async (scenario) => {
  const { result, status } = await request('/api/simulate', 'POST', {
    endpointId: ep._id,
    type: 'orders.paid',
    scenario,
    payload: { order: 21 },
  })
  assert.equal(status, 201)
  return event(result.id)
}

before(async () => {
  store = await database(undefined, true)
  app = await createApp(store, { worker: false, retryMs: 10 })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  base = 'http://127.0.0.1:' + app.server.address().port
  ep = (await request('/api/endpoints', 'POST', { name: 'Billing', slug: 'billing' })).result
  secret = (await request('/api/endpoints/' + ep._id + '/secret')).result.secret
})
after(async () => {
  await app?.close()
  await store?.close()
})

test('Secrets are separate from lists. Reject missing, invalid and cross-origin requests', async () => {
  assert.equal(typeof secret, 'string')
  assert.equal((await request('/api/endpoints')).result.items[0].secret, undefined)
  assert.equal((await send('invalid', { 'X-HookProof-Secret': 'no' })).status, 401)
  assert.equal((await request('/hooks/billing', 'POST', { id: 'missing' })).status, 401)
  assert.equal(
    (await request('/api/endpoints', 'GET', null, { Origin: 'https://invalid.example' })).status,
    403
  )
})

test('Validation rejects missing IDs, malformed stream metadata and oversized payloads', async () => {
  assert.equal((await send(undefined)).status, 400)
  assert.equal((await send('e', { 'X-Sequence': '4' })).status, 400)
  assert.equal((await send('e', { 'X-Stream-Id': 'user', 'X-Sequence': '-7' })).status, 400)
  assert.equal((await send('a'.repeat(66000))).status, 413)
  assert.equal((await request('/api/events?page=-1')).status, 400)
})

test('Five concurrent posts create exactly one deliverable record and four linked duplicates', async () => {
  const results = await Promise.all(Array.from({ length: 5 }, () => send('concurrent')))
  const originals = results.filter((r) => r.status === 202)
  assert.equal(originals.length, 1)
  const id = originals[0].result.id
  const extras = results.filter((r) => r.status === 200)
  assert.equal(extras.length, 4)
  assert.ok(extras.every((r) => r.result.originalId === id))
  await Promise.all(Array.from({ length: 4 }, () => app.engine.processOne(id)))
  const record = await event(id)
  assert.equal(record.status, 'delivered')
  assert.equal(record.attempts.length, 1)
  assert.equal(record.code, 200)
  assert.equal((await request('/api/events/' + extras[0].result.id + '/replay', 'POST')).status, 409)
})

test('An event ID may be reused across endpoints, while paths stay unique', async () => {
  const config = { name: 'Warehouse', slug: 'warehouse' }
  const second = await request('/api/endpoints', 'POST', config)
  assert.equal(second.status, 201)
  const collision = await request('/api/endpoints', 'POST', config)
  assert.equal(collision.status, 409)
  assert.equal(collision.result.error, 'This endpoint path already exists.')
  const key = (await request('/api/endpoints/' + second.result._id + '/secret')).result.secret
  const r = await request('/hooks/warehouse', 'POST', { id: 'concurrent' }, { 'X-HookProof-Secret': key })
  assert.equal(r.status, 202)
  await app.engine.processOne(r.result.id)
})

test('Out-of-order and repeated sequence numbers are skipped. Old replays recheck order', async () => {
  const sendSequence = async (sequence) => {
    const r = await send(randomUUID(), { 'X-Stream-Id': 'user42', 'X-Sequence': String(sequence) })
    await app.engine.processOne(r.result.id)
    return event(r.result.id)
  }
  const first = await sendSequence(3)
  assert.equal(first.status, 'delivered')
  assert.equal((await sendSequence(2)).status, 'stale')
  assert.equal((await sendSequence(3)).status, 'stale')
  assert.equal((await sendSequence(4)).status, 'delivered')
  await app.engine.replay(first._id)
  await app.engine.processOne(first._id)
  assert.equal((await event(first._id)).status, 'stale')
})

test('Replay recovers from a forced failure and retains original response and payload', async () => {
  const failed = await simulate('failure')
  assert.equal(failed.code, 503)
  const replay = () => request('/api/events/' + failed._id + '/replay', 'POST')
  assert.equal((await replay()).status, 202)
  assert.equal((await replay()).status, 409)
  await app.engine.processOne(failed._id)
  const recovered = await event(failed._id)
  assert.equal(recovered.body, failed.body)
  assert.equal(recovered.eventId, failed.eventId)
  assert.equal(recovered.status, 'delivered')
  assert.deepEqual(
    recovered.attempts.map((a) => a.code),
    [503, 200]
  )
})

test('A transient 503 schedules a bounded automatic retry', async () => {
  const failure = await simulate('transient')
  assert.equal(failure.status, 'queued')
  await delay(25)
  await app.engine.processOne(failure._id)
  const success = await event(failure._id)
  assert.equal(success.status, 'delivered')
  assert.equal(success.due, null)
  assert.equal(success.attempts[1].number, 2)
})

test('Simulator and search preserve duplicates, latest status and pagination', async () => {
  const entry = await simulate('duplicate')
  const matches = (await request('/api/events?mode=demo&size=2&status=duplicate&q=' + entry.eventId)).result
  assert.equal(matches.total, 4)
  assert.equal(matches.items.length, 2)
  assert.ok(matches.items.every((e) => e.originalId === entry._id && e.body === undefined))
  assert.equal((await request('/api/events?q=%5B.*')).result.total, 0)
  assert.equal((await simulate('stale')).status, 'stale')
  const stats = (await request('/api/summary?mode=demo&range=1h')).result
  assert.equal(stats.buckets.length, 24)
  assert.equal(
    stats.buckets.reduce((s, b) => s + b.total, 0),
    await store.events.countDocuments({ mode: 'demo' })
  )
})

test('Endpoint configuration only allows known destinations and supports pause and archive', async () => {
  const config = { name: 'Spare', slug: 'extra', target: 'https://unknown.invalid' }
  assert.equal((await request('/api/endpoints', 'POST', config)).status, 400)
  config.target = 'Sandbox'
  const extra = (await request('/api/endpoints', 'POST', config)).result
  const path = '/api/endpoints/' + extra._id
  assert.equal((await request(path, 'PUT', { ...config, enabled: false })).result.enabled, false)
  assert.equal(
    (
      await request('/api/simulate', 'POST', {
        endpointId: extra._id,
        type: 'a',
        scenario: 'success',
        payload: {},
      })
    ).status,
    404
  )
  assert.equal((await request(path, 'DELETE')).status, 204)
  assert.equal((await request(path + '/secret')).status, 404)
})

test('Socket.IO notifies an open dashboard when a new event arrives', { timeout: 5000 }, async () => {
  const socket = io(base, { reconnection: false })
  try {
    await once(socket, 'connect')
    const notification = once(socket, 'refresh')
    await send('realtime')
    await notification
  } finally {
    socket.disconnect()
  }
})

test('Protected dashboard requires login, then invalidates the cookie on logout', async () => {
  const original = base
  const password = randomUUID()
  const protectedApp = await createApp(store, { password, worker: false })
  try {
    protectedApp.server.listen(0, '127.0.0.1')
    await once(protectedApp.server, 'listening')
    base = 'http://127.0.0.1:' + protectedApp.server.address().port
    assert.equal((await request('/api/events')).status, 401)
    assert.equal((await request('/api/login', 'POST', { password: 'wrong' })).status, 401)
    const { cookie } = await request('/api/login', 'POST', { password })
    assert.equal((await request('/api/events', 'GET', null, { cookie })).status, 200)
    await request('/api/logout', 'POST', null, { cookie })
    assert.equal((await request('/api/events', 'GET', null, { cookie })).status, 401)
  } finally {
    base = original
    await protectedApp.close()
  }
})

test('Trusted destination receives original JSON and stable replay key but no sender secret', async () => {
  const { createServer } = await import('node:http')
  const receipts = []
  const receiver = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    receipts.push({ headers: req.headers, body })
    res.writeHead(201).end('received')
  })
  receiver.listen(0, '127.0.0.1')
  await once(receiver, 'listening')
  const original = base
  const local = await createApp(store, {
    worker: false,
    targets: new Map([['Mock', 'http://127.0.0.1:' + receiver.address().port]]),
  })
  try {
    local.server.listen(0, '127.0.0.1')
    await once(local.server, 'listening')
    base = 'http://127.0.0.1:' + local.server.address().port
    const endpoint = (
      await request('/api/endpoints', 'POST', { name: 'Integrator', slug: 'third-party', target: 'Mock' })
    ).result
    const key = (await request('/api/endpoints/' + endpoint._id + '/secret')).result.secret
    const body = { id: 'external-1', type: 'payment.received', amount: 42 }
    const posted = await request('/hooks/third-party', 'POST', body, { 'X-HookProof-Secret': key })
    await local.engine.processOne(posted.result.id)
    await local.engine.replay(posted.result.id)
    await local.engine.processOne(posted.result.id)
    assert.equal(receipts.length, 2)
    assert.equal(receipts[0].body, JSON.stringify(body))
    assert.equal(receipts[0].headers['x-hookproof-secret'], undefined)
    assert.equal(receipts[0].headers['idempotency-key'], receipts[1].headers['idempotency-key'])
    assert.equal((await event(posted.result.id)).code, 201)
    await request('/api/simulate', 'POST', {
      endpointId: endpoint._id,
      scenario: 'success',
      type: 'payment.received',
      payload: {},
    })
    assert.equal(receipts.length, 2)
  } finally {
    base = original
    await local.close()
    receiver.close()
  }
})

test('Forwarding configuration reports invalid data without printing private URL values', () => {
  assert.equal(parseTargets().size, 0)
  assert.equal(
    parseTargets('{"Partner":"https://example.org/events"}').get('Partner'),
    'https://example.org/events'
  )
  for (const raw of [
    '{"private-value":',
    'null',
    '[]',
    'true',
    '{"Sandbox":"https://example.org"}',
    '{"Partner":"http://example.org/private-value"}',
    '{"Partner":"private-value"}',
  ]) {
    assert.throws(
      () => parseTargets(raw),
      (e) => e.message.includes('FORWARD_TARGETS') && !e.message.includes('private-value')
    )
  }
})

test('A non-JSON webhook returns 415 and creates no receipt', async () => {
  const id = randomUUID()
  assert.equal((await send(id, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal(await store.events.countDocuments({ eventId: id }), 0)
})

test('A conflict outside the sender ID index does not claim an endpoint path conflict', async () => {
  const type = 'unique.review'
  const index = await store.events.createIndex(
    { type: 1 },
    { unique: true, partialFilterExpression: { type } }
  )
  try {
    const headers = { 'X-Event-Type': type }
    assert.equal((await send(randomUUID(), headers)).status, 202)
    const conflict = await send(randomUUID(), headers)
    assert.equal(conflict.status, 409)
    assert.equal(conflict.result.error, 'A record with this unique key already exists.')
    assert.equal(await store.events.countDocuments({ type }), 1)
  } finally {
    await store.events.dropIndex(index)
  }
})

test('When sequence 2 precedes sequence 1 only the higher update reaches the receiver', async () => {
  const stream = randomUUID()
  for (const sequence of [2, 1]) {
    const r = await send(randomUUID(), { 'X-Stream-Id': stream, 'X-Sequence': String(sequence) })
    assert.equal(r.status, 202)
    await app.engine.processOne(r.result.id)
    const e = await event(r.result.id)
    assert.equal(e.status, sequence === 2 ? 'delivered' : 'stale')
    assert.equal(e.attempts.length, sequence === 2 ? 1 : 0)
  }
})
