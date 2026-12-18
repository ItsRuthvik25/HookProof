import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { problem } from './validation.js'

// A real loopback HTTP receiver keeps test events away from configured services.
export async function sandbox() {
  const server = createServer(async (req, res) => {
    for await (const chunk of req) {
      /* consume the POST */
    }
    const fail = req.url === '/unavailable'
    setTimeout(
      () => {
        res.writeHead(fail ? 503 : 200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(fail ? { error: 'Test receiver unavailable' } : { accepted: true }))
      },
      fail ? 120 : 45
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      }),
  }
}

async function readPreview(response) {
  if (!response.body) return ''
  let bytes = Buffer.alloc(0)
  for await (const part of response.body) {
    bytes = Buffer.concat([bytes, part.subarray(0, 4096 - bytes.length)])
    if (bytes.length >= 4096) break
  }
  return bytes.toString('utf8')
}

export function delivery(store, receiver, targets, notify, retryMs = 2000) {
  const { events, streams } = store
  // One worker per installation. Stream locks also cover overlapping HTTP arrivals.
  const locks = new Map()
  function serialized(key, task) {
    const current = (locks.get(key) || Promise.resolve()).catch(() => {}).then(task)
    locks.set(key, current)
    return current.finally(() => {
      if (locks.get(key) === current) locks.delete(key)
    })
  }
  const streamKey = (e) => e.endpointId + '/' + e.stream
  const ordered = (e, task) => (e.stream ? serialized(streamKey(e), task) : task())

  async function outdated(e) {
    if (!e.stream) return false
    // The owner may retry the same sequence. A different ID cannot take it.
    const newer = { $gt: [e.sequence, { $ifNull: ['$high', -1] }] }
    const record = await streams.findOneAndUpdate(
      { _id: streamKey(e) },
      [
        {
          $set: {
            high: { $cond: [newer, e.sequence, '$high'] },
            owner: { $cond: [newer, e._id, '$owner'] },
          },
        },
      ],
      { upsert: true, returnDocument: 'after' }
    )
    return record.owner !== e._id
  }

  async function ingest(ep, data, scenario = null, received = new Date()) {
    const e = {
      _id: randomUUID(),
      endpointId: ep._id,
      slug: ep.slug,
      source: ep.name,
      target: scenario ? 'Sandbox' : ep.target,
      retries: ep.retries,
      scenario,
      ...data,
      received,
      original: true,
      status: 'queued',
      attempts: [],
      replays: 0,
      runAttempt: 0,
      due: received,
      code: null,
      duration: null,
    }
    try {
      await events.insertOne(e)
    } catch (err) {
      if (err.code !== 11000) throw err
      const original = await events.findOne({ endpointId: ep._id, eventId: e.eventId, original: true })
      if (!original) throw err
      Object.assign(e, { status: 'duplicate', original: false, originalId: original._id, due: null })
      await events.insertOne(e)
    }
    notify()
    return e
  }

  async function post(e) {
    const simulatedFailure =
      e.replays === 0 && (e.scenario === 'failure' || (e.scenario === 'transient' && e.runAttempt === 0))
    const local = e.target === 'Sandbox'
    const url = local
      ? receiver.url + (simulatedFailure ? '/unavailable' : '/accepted')
      : targets.get(e.target)
    const start = Date.now()
    const attempt = { at: new Date(), run: e.replays, number: e.runAttempt + 1, code: null }
    try {
      if (!url) throw new Error('Destination unavailable')
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
        headers: {
          'content-type': 'application/json',
          'x-event-id': e.eventId,
          'x-event-type': e.type,
          'idempotency-key': e.endpointId + ':' + e.eventId,
          ...(e.stream && { 'x-stream-id': e.stream, 'x-sequence': String(e.sequence) }),
        },
        body: e.body,
      })
      attempt.code = response.status
      attempt.body = await readPreview(response)
    } catch (err) {
      attempt.body = !url
        ? 'Destination unavailable'
        : err.name === 'TimeoutError'
          ? 'Timed out after 5 seconds'
          : 'Connection failed'
    }
    attempt.duration = Date.now() - start
    return attempt
  }

  async function processOne(id) {
    const now = new Date()
    const e = await events.findOneAndUpdate(
      {
        ...(id && { _id: id }),
        status: 'queued',
        due: { $lte: now },
      },
      { $set: { due: new Date(+now + 30000) } },
      { sort: { due: 1, received: 1 } }
    )
    if (!e) return false
    await ordered(e, async () => {
      if (await outdated(e)) {
        await events.updateOne({ _id: e._id }, { $set: { status: 'stale', due: null } })
      } else {
        const attempt = await post(e)
        const { code, duration } = attempt
        const ok = code >= 200 && code < 300
        const transient = !code || code >= 500 || [408, 429].includes(code)
        const retry = transient && e.runAttempt < e.retries && e.scenario !== 'failure'
        const status = ok ? 'delivered' : retry ? 'queued' : 'failed'
        const due = retry ? new Date(Date.now() + retryMs * 2 ** e.runAttempt) : null
        await events.updateOne(
          { _id: e._id },
          {
            $set: { status, due, code, duration },
            $inc: { runAttempt: 1 },
            $push: { attempts: { $each: [attempt], $slice: -40 } },
          }
        )
      }
      notify()
    })
    return true
  }

  async function replay(id) {
    const e = await events.findOneAndUpdate(
      {
        _id: id,
        original: true,
        status: { $in: ['failed', 'delivered'] },
      },
      {
        $set: { status: 'queued', due: new Date(), runAttempt: 0, duration: null, code: null },
        $inc: { replays: 1 },
      },
      { returnDocument: 'after' }
    )
    if (!e) throw problem(409, 'Only completed original deliveries can be replayed.')
    notify()
    return e
  }

  async function simulate(ep, { scenario, type, payload }) {
    const id = 'evt_' + randomUUID().replaceAll('-', '').slice(0, 16)
    const send = async (eventId, extra = {}) => {
      const e = await ingest(ep, { eventId, type, body: JSON.stringify(payload), ...extra }, scenario)
      if (e.original) await processOne(e._id)
      return e._id
    }
    if (scenario === 'stale') {
      await send(id, { stream: id, sequence: 2 })
      return send(id + '_late', { stream: id, sequence: 1 })
    }
    const originalId = await send(id)
    if (scenario === 'duplicate') for (let i = 0; i < 4; i++) await send(id)
    return originalId
  }

  let active, timer
  function start() {
    timer = setInterval(() => {
      if (active) return
      active = Promise.allSettled(Array.from({ length: 4 }, () => processOne()))
        .then((results) => {
          for (const r of results)
            if (r.status === 'rejected') console.error('Worker error:', r.reason.message)
        })
        .finally(() => {
          active = null
        })
    }, 300)
  }
  return {
    ingest,
    simulate,
    processOne,
    replay,
    start,
    stop: async () => {
      clearInterval(timer)
      await active
    },
  }
}
