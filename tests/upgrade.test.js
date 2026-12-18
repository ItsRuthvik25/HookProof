import { test, before, after } from 'node:test'
import { createHmac, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { createApp } from '../server/app.js'
import { database } from '../server/database.js'
import { validSignature } from '../server/github.js'
import { differences, diagnose } from '../client/analysis.js'
import { emailSender } from '../server/monitor.js'

let db,
  app,
  url,
  receiver,
  status = 503,
  requests = 0
const inbox = []
before(async () => {
  db = await database(undefined, true)
  receiver = createServer((req, res) => {
    requests++
    req.resume()
    res.writeHead(status).end('response')
  })
  receiver.listen(0, '127.0.0.1')
  await once(receiver, 'listening')
  app = await createApp(db, {
    worker: false,
    sendMail: async (item) => {
      inbox.push(item.kind)
    },
    targets: new Map([['Local', 'http://127.0.0.1:' + receiver.address().port]]),
  })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  url = 'http://127.0.0.1:' + app.server.address().port
})
after(async () => {
  await app?.close()
  await db?.close()
  receiver?.close()
})

const api = async (path, body) => {
  const response = await fetch(url + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  assert.ok(response.ok, path + ' failed ' + response.status)
  if (response.status !== 204) return response.json()
}
async function create(slug, options = {}) {
  const ep = await api('endpoints', { name: slug, slug, ...options })
  const { secret } = await api('endpoints/' + ep._id + '/secret')
  return { ...ep, secret }
}
async function signed(ep, body, id, signature) {
  const raw = JSON.stringify(body, null, 2)
  const hash = createHmac('sha256', ep.secret).update(raw).digest('hex')
  const res = await fetch(url + '/hooks/' + ep.slug, {
    method: 'POST',
    body: raw,
    headers: {
      'content-type': 'application/json',
      'X-GitHub-Event': 'push',
      'X-GitHub-Delivery': id,
      'X-Hub-Signature-256': signature ?? 'sha256=' + hash,
      'X-HookProof-Secret': ep.secret,
    },
  })
  return { status: res.status, body: await res.json() }
}
const record = (id) => db.events.findOne({ _id: id })
const data = { type: 'invoice.paid', body: '{"amount":100}' }
async function deliver(ep, scenario = null, id = randomUUID()) {
  const e = await app.engine.ingest(ep, { eventId: id, ...data }, scenario)
  await app.engine.processOne(e._id)
  return record(e._id)
}
test('HMAC matches GitHub published test vector and rejects changed bytes', () => {
  const expected = 'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17'
  const secret = "It's a Secret to Everybody"
  assert.ok(validSignature(secret, Buffer.from('Hello, World!'), expected))
  assert.equal(validSignature(secret, Buffer.from('hello, World!'), expected), false)
})
test('GitHub-only endpoint enforces signature, repository, redelivery ID and rotated key', async () => {
  const ep = await create('signed', { provider: 'github', repository: 'acme/hookproof' })
  const id = randomUUID(),
    payload = {
      repository: { full_name: 'acme/HookProof' },
      sender: { login: 'demo' },
      ref: 'refs/heads/main',
      text: 'హలో',
    }
  assert.equal((await signed(ep, payload, id, 'sha256=wrong')).status, 401)
  assert.equal((await signed(ep, { repository: { full_name: 'other/repo' } }, id)).status, 403)
  assert.equal(await db.events.countDocuments({ endpointId: ep._id }), 0)
  const first = await signed(ep, payload, id)
  assert.equal(first.status, 202)
  const saved = await record(first.body.id)
  assert.equal(saved.github.actor, 'demo')
  assert.equal(saved.type, 'push')
  assert.equal(saved.body, JSON.stringify(payload, null, 2))
  assert.equal(saved.mode, 'live')
  assert.equal((await signed(ep, payload, id)).body.originalId, saved._id)
  await api('endpoints/' + ep._id + '/rotate', {})
  assert.equal((await signed(ep, payload, randomUUID())).status, 401)
})
test('Modes have separate event IDs, counts and alert state', async () => {
  const ep = await create('checkout')
  const id = randomUUID()
  const simulated = await deliver(ep, 'failure', id)
  const live = await deliver(ep, null, id)
  assert.equal(simulated.status, 'failed')
  assert.equal(live.status, 'delivered')
  const search = 'events?endpointId=' + ep._id
  assert.equal((await api(search)).total, 1)
  assert.equal((await api(search + '&mode=demo')).items[0].status, 'failed')
  assert.equal((await api('summary')).failed, 0)
  assert.equal((await api('summary?mode=demo')).failed, 1)
  assert.equal((await api('alerts?mode=demo')).unread, 1)
  assert.equal((await api('alerts')).unread, 0)
  await api('alerts/read?mode=demo', {})
  assert.equal((await api('alerts?mode=demo')).unread, 0)
  assert.deepEqual(inbox, [])
})
test('Circuit holds deliveries, admits one probe, reopens and reports recovery once', async () => {
  const ep = await create('failing', { target: 'Local', retries: 0, threshold: 2, cooldown: 5 })
  await deliver(ep)
  await deliver(ep)
  const held = await deliver(ep)
  assert.equal(held.status, 'queued')
  assert.equal(requests, 2)
  assert.equal(held.attempts.length, 0)
  const cut = await db.circuits.findOne({ endpointId: ep._id })
  assert.equal(cut.state, 'open')
  assert.deepEqual(inbox, ['open'])
  const elapse = async () => {
    await db.circuits.updateOne({ _id: cut._id }, { $set: { until: new Date(0) } })
    await db.events.updateMany({ endpointId: ep._id, status: 'queued' }, { $set: { due: new Date(0) } })
  }
  await elapse()
  await Promise.all([app.engine.processOne(held._id), deliver(ep)])
  assert.equal(requests, 3)
  assert.equal((await db.circuits.findOne({ _id: cut._id })).state, 'open')
  assert.deepEqual(inbox, ['open'])
  await elapse()
  status = 200
  const pending = await db.events.findOne({ endpointId: ep._id, status: 'queued' })
  await app.engine.processOne(pending._id)
  assert.equal((await record(pending._id)).status, 'delivered')
  assert.deepEqual(inbox, ['open', 'recovery'])
  const health = (await api('health')).items.find((e) => e._id === ep._id)
  assert.equal(health.state, 'closed')
  assert.equal(health.streak, 0)
  assert.equal(health.rate, 25)
  assert.equal(health.failed, 3)
})
test('Custom retry code policy, delay cap, retry limit and diagnostics', async () => {
  const ep = await create('slow', {
    target: 'Local',
    retries: 2,
    retryCodes: [429],
    maxDelay: 1,
    delay: 20,
    strategy: 'linear',
  })
  status = 503
  const fail = await deliver(ep)
  assert.equal(fail.status, 'failed')
  assert.equal(diagnose(fail).title, 'Service unavailable')
  status = 429
  const e = await deliver(ep)
  assert.ok(e.due - Date.now() <= 1000)
  assert.equal(e.status, 'queued')
  for (let i = 0; i < 2; i++) {
    await db.events.updateOne({ _id: e._id }, { $set: { due: new Date(0) } })
    await app.engine.processOne(e._id)
  }
  const result = await record(e._id)
  assert.equal(result.attempts.length, 3)
  assert.equal(result.status, 'failed')
  assert.equal(diagnose(result).title, 'Rate limited')
})
test('Only failed originals from selected mode queue for bulk replay', async () => {
  const ep = await create('bulk')
  const a = await deliver(ep, 'failure'),
    b = await deliver(ep, 'failure'),
    c = await deliver(ep, 'success')
  const ids = [a._id, b._id, c._id, a._id]
  assert.equal((await api('bulk-replay', { mode: 'live', ids })).accepted.length, 0)
  const result = await api('bulk-replay', { mode: 'demo', ids })
  assert.equal(result.accepted.length, 2)
  assert.deepEqual(result.skipped, [c._id])
  assert.equal((await api('bulk-replay', { mode: 'demo', ids })).accepted.length, 0)
})
test('Comparison matches previous success from the same traffic mode and detects type changes', async () => {
  const ep = await create('history')
  const original = await deliver(ep, 'success')
  await deliver(ep)
  const current = await deliver(ep, 'failure')
  const { previous } = await api('events/' + current._id + '/reference')
  assert.equal(previous._id, original._id)
  const result = differences({ a: 1, b: [null], c: 'x', 'a/b': 'x' }, { a: '1', b: [null, 0], 'a/b': 'z' })
  assert.deepEqual(
    result.rows.map((r) => r.change),
    ['Type changed', 'Added', 'Removed', 'Modified']
  )
  assert.equal(result.rows.at(-1).path, '/a~1b')
  assert.equal(differences({ x: false, y: 0 }, { y: 0, x: false }).rows.length, 0)
})
test('Email only activates with an explicit configuration', () => {
  assert.equal(emailSender({}), null)
  assert.throws(() => emailSender({ SMTP_HOST: 'invalid' }))
})

test('Upgrading a v1 database keeps old events and splits the legacy index without data loss', async () => {
  const { MongoMemoryServer } = await import('mongodb-memory-server-core')
  const { MongoClient } = await import('mongodb')
  const instance = await MongoMemoryServer.create({
    binary: { version: process.env.MONGOMS_VERSION || '7.0.24' },
    instance: { args: process.platform === 'win32' ? [] : ['--nounixsocket'] },
  })
  const uri = instance.getUri('upgrade')
  const raw = new MongoClient(uri)
  let migrated
  try {
    const records = raw.db().collection('events')
    await records.createIndex(
      { endpointId: 1, eventId: 1 },
      { unique: true, partialFilterExpression: { original: true }, name: 'one_original' }
    )
    const original = { endpointId: 'old', original: true }
    await records.insertMany([
      { ...original, eventId: 'one', scenario: 'sample' },
      { ...original, eventId: 'two', scenario: null },
      { ...original, eventId: 'three', scenario: 'success' },
    ])
    migrated = await database(uri)
    assert.equal(await records.countDocuments({ mode: 'demo' }), 2)
    assert.equal(await records.countDocuments({ mode: 'live' }), 1)
    assert.equal(await records.indexExists('one_original'), false)
    await records.insertOne({ ...original, eventId: 'one', mode: 'live' })
    assert.equal(await records.countDocuments(), 4)
    await assert.rejects(records.insertOne({ ...original, eventId: 'one', mode: 'live' }), { code: 11000 })
  } finally {
    await raw.close()
    await migrated?.close()
    await instance.stop()
  }
})
