import { stage, tracePush, incidentOutcome, reason, audit } from './incident.js'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { monitor, circuitId } from './monitor.js'
import { problem } from './validation.js'

// A real loopback HTTP receiver keeps test events away from configured services.
export async function sandbox() {
  const server = createServer(async (req, res) => {
    for await (const chunk of req) {
      /* consume the POST */
    }
    const params = new URL(req.url, 'http://localhost').searchParams
    const code = Number(params.get('code') || 200)
    const fail = code >= 400
    const wait = Number(params.get('wait') || 0)
    setTimeout(
      () => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify(
            fail
              ? { error: 'Sandbox returned HTTP ' + code }
              : {
                  accepted: true,
                  testHeaders: Object.keys(req.headers).filter((k) => k.startsWith('x-test-')),
                }
          )
        )
      },
      wait || (fail ? 120 : 45)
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

export function delivery(store, receiver, targets, notify, retryMs, sendMail) {
  const watch = monitor(store, notify, sendMail)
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
  const streamKey = (e) => (e.mode === 'demo' ? 'demo/' : '') + e.endpointId + '/' + e.stream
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
      mode: scenario ? 'demo' : 'live',
      threshold: ep.threshold ?? 3,
      cooldown: ep.cooldown ?? 30,
      delay: ep.delay ?? 2,
      strategy: ep.strategy ?? 'exponential',
      timeout: ep.timeout ?? 5,
      maxDelay: ep.maxDelay ?? 300,
      retryCodes: ep.retryCodes ?? null,
      ...data,
      received,
      updated: new Date(),
      trace: [
        stage('receive', 'Request received', received),
        stage(
          'validate',
          data.github
            ? 'GitHub signature verified'
            : scenario
              ? 'Sandbox input validated'
              : 'Endpoint secret verified'
        ),
        stage('dedupe', 'Original ID admitted'),
        stage('queue', 'Delivery queued'),
      ],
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
      // Only the original_per_mode index represents a repeated sender event.
      const key = err.keyPattern
      if (
        err.code !== 11000 ||
        key?.mode !== 1 ||
        key.endpointId !== 1 ||
        key.eventId !== 1 ||
        Object.keys(key).length !== 3
      )
        throw err
      const original = await events.findOne({
        mode: e.mode,
        endpointId: ep._id,
        eventId: e.eventId,
        original: true,
      })
      if (!original) throw err
      e.trace = e.trace.slice(0, 2).concat(stage('duplicate', 'Duplicate blocked'))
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
    const sandboxCode = simulatedFailure ? 503 : e.replays === 0 ? (e.testCode ?? 200) : 200
    const url = local
      ? receiver.url + '/receive?code=' + sandboxCode + '&wait=' + (e.replays === 0 ? (e.testDelay ?? 0) : 0)
      : targets.get(e.target)
    const start = Date.now()
    const attempt = { at: new Date(), run: e.replays, number: e.runAttempt + 1, code: null }
    try {
      if (!url) throw new Error('Destination unavailable')
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout((e.timeout ?? 5) * 1000),
        headers: {
          ...(local && e.testHeaders),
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
      attempt.code = null
      attempt.body = !url
        ? 'Destination unavailable'
        : err.name === 'TimeoutError'
          ? 'Timed out after ' + (e.timeout ?? 5) + ' seconds'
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
    await serialized('circuit:' + circuitId(e), () =>
      ordered(e, async () => {
        if (await outdated(e)) {
          await events.updateOne(
            { _id: e._id },
            {
              $set: { status: 'stale', updated: new Date(), due: null },
              $push: { trace: tracePush(stage('stale', 'Outdated sequence blocked')) },
            }
          )
        } else {
          if (!(await watch.before(e))) {
            notify()
            return
          }
          await events.updateOne(
            { _id: e._id },
            {
              $unset: { heldUntil: '' },
              $set: { updated: new Date() },
              $push: { trace: tracePush(stage('send', 'Sending attempt ' + (e.runAttempt + 1))) },
            }
          )
          notify()
          const attempt = await post(e)
          const { code, duration } = attempt
          const ok = code >= 200 && code < 300
          const transient =
            !code || (e.retryCodes ? e.retryCodes.includes(code) : code >= 500 || [408, 429].includes(code))
          const retry = transient && e.runAttempt < e.retries && e.scenario !== 'failure'
          const status = ok ? 'delivered' : retry ? 'queued' : 'failed'
          const factor =
            e.strategy === 'fixed' ? 1 : e.strategy === 'linear' ? 1 + e.runAttempt : 2 ** e.runAttempt
          const delay = Math.min((e.maxDelay ?? 300) * 1000, (retryMs ?? (e.delay ?? 2) * 1000) * factor)
          const due = retry ? new Date(Date.now() + delay) : null
          const finish = new Date()
          const outcome = code ? 'HTTP ' + code : attempt.body
          const steps = [stage(ok ? 'delivered' : 'error', outcome + ' · ' + duration + ' ms', finish)]
          if (retry) steps.push(stage('retry', 'Retry scheduled in ' + delay / 1000 + 's', finish))
          if (status === 'failed') steps.push(stage('failed', 'Moved to dead-letter queue', finish))
          const dead =
            status === 'failed'
              ? {
                  state: 'Waiting',
                  at: finish,
                  priority: e.dead?.priority ?? 'Normal',
                  note: e.dead?.note ?? '',
                  reason: reason(e, attempt),
                  exhausted: transient && e.runAttempt >= e.retries && e.scenario !== 'failure',
                }
              : e.dead
                ? { ...e.dead, state: ok ? 'Recovered' : 'Retrying' }
                : null
          await events.updateOne(
            { _id: e._id },
            {
              $set: { status, due, code, duration, updated: finish, ...(dead && { dead }) },
              $inc: { runAttempt: 1 },
              $push: { trace: tracePush(...steps), attempts: { $each: [attempt], $slice: -40 } },
            }
          )
          await watch.after(e, status, code)
          await incidentOutcome(store, e, status, attempt)
        }
        notify()
      })
    )
    return true
  }

  async function replay(id, restrict = {}, scheduledAt = null) {
    const e = await events.findOneAndUpdate(
      {
        _id: id,
        original: true,
        status: { $in: ['failed', 'delivered'] },
        ...restrict,
        'dead.state': { $nin: ['Quarantined', 'Archived'] },
      },
      {
        $set: {
          ...(scheduledAt && { 'dead.state': 'Scheduled' }),
          status: 'queued',
          updated: new Date(),
          due: scheduledAt || new Date(),
          runAttempt: 0,
          duration: null,
          code: null,
        },
        $push: {
          trace: tracePush(
            stage(
              'replay',
              scheduledAt ? 'Replay scheduled for ' + scheduledAt.toISOString() : 'Manual replay queued'
            )
          ),
        },
        $inc: { replays: 1 },
      },
      { returnDocument: 'after' }
    )
    if (!e) throw problem(409, 'Only completed original deliveries can be replayed.')
    await audit(store, scheduledAt ? 'Replay scheduled' : 'Replay requested', e._id, e.mode)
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
      await watch.close()
    },
  }
}
