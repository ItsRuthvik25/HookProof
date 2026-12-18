import nodemailer from 'nodemailer'
import { randomUUID } from 'node:crypto'
import { rangeMs } from './validation.js'

export function emailSender(env) {
  if (!env.SMTP_HOST) return null
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASSWORD: pass, SMTP_FROM: from, ALERT_TO: to } = env
  const port = Number(env.SMTP_PORT || 587)
  if (!from || !to || !port || !!user !== !!pass)
    throw new Error('Check SMTP_FROM, ALERT_TO, SMTP_PORT and SMTP credentials.')
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: user ? { user, pass } : undefined,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
    disableFileAccess: true,
    disableUrlAccess: true,
  })
  return (alert) =>
    transport.sendMail({
      from,
      to,
      subject: 'HookProof • ' + alert.title + ' • /hooks/' + alert.slug,
      text: [
        alert.title,
        'Endpoint /hooks/' + alert.slug,
        alert.message,
        alert.created.toISOString(),
        'Open HookProof to inspect the affected event.',
      ].join('\n'),
    })
}

export const circuitId = (e) => JSON.stringify([e.mode, e.endpointId, e.target])
export function monitor(store, notify, sendMail) {
  const { circuits, alerts } = store
  const pending = new Set()
  async function alert(e, kind, title, message, email = true) {
    const send = !!(email && e.mode === 'live' && sendMail)
    const item = {
      _id: randomUUID(),
      created: new Date(),
      kind,
      title,
      message,
      slug: e.slug,
      endpointId: e.endpointId,
      mode: e.mode,
      receipt: e._id,
      read: false,
      email: send ? 'sending' : 'off',
    }
    await alerts.insertOne(item)
    if (send) {
      const job = Promise.resolve()
        .then(() => sendMail(item))
        .then(
          () => 'sent',
          () => 'failed'
        )
        .then((email) => alerts.updateOne({ _id: item._id }, { $set: { email } }))
        .then(notify)
        .catch(() => console.error('Unable to update alert status'))
        .finally(() => pending.delete(job))
      pending.add(job)
    }
  }

  // The worker serializes each circuit. An elapsed cooldown admits one real queued request.
  async function before(e) {
    const _id = circuitId(e)
    const circuit = await circuits.findOne({ _id })
    if (circuit?.until > new Date()) {
      await store.events.updateOne(
        { _id: e._id },
        {
          $set: { due: circuit.until, heldUntil: circuit.until, updated: new Date() },
          $push: {
            trace: {
              $each: [{ kind: 'hold', label: 'Circuit open · waiting for probe', at: new Date() }],
              $slice: -100,
            },
          },
        }
      )
      return false
    }
    if (circuit?.until) {
      await circuits.updateOne({ _id }, { $set: { state: 'half-open' } })
      notify()
    }
    return true
  }

  async function after(e, status, code) {
    const _id = circuitId(e)
    const prior = await circuits.findOne({ _id })
    const probe = prior?.state === 'half-open'
    if (status === 'queued' && !probe) return
    const success = status === 'delivered'
    const streak = success ? 0 : (prior?.streak || 0) + 1
    const open = !success && (probe || streak >= (e.threshold ?? 3))
    const until = open ? new Date(Date.now() + (e.cooldown ?? 30) * 1000) : null
    await circuits.updateOne(
      { _id },
      {
        $set: {
          mode: e.mode,
          endpointId: e.endpointId,
          target: e.target,
          state: open ? 'open' : 'closed',
          until,
          streak,
          updated: new Date(),
        },
      },
      { upsert: true }
    )
    if (success && prior?.streak) {
      await alert(
        e,
        'recovery',
        'Delivery recovered',
        'A delivery succeeded after ' + prior.streak + ' consecutive failed runs.',
        probe
      )
    } else if (open && !probe) {
      await alert(
        e,
        'open',
        'Circuit opened',
        streak + ' consecutive failures. Pending deliveries will wait until ' + until.toISOString() + '.'
      )
    } else if (!success && streak === 1) {
      await alert(
        e,
        'failure',
        'Delivery failed',
        (code ? 'HTTP ' + code : 'Connection error') +
          ' after the configured attempts. Inspect the response before replaying.',
        false
      )
    }
  }
  return { before, after, close: () => Promise.allSettled([...pending]) }
}

export async function health(store, mode, range) {
  const since = new Date(Date.now() - (Object.hasOwn(rangeMs, range) ? rangeMs[range] : rangeMs['24h']))
  const [endpoints, groups, states] = await Promise.all([
    store.endpoints.find({ archived: { $ne: true } }, { projection: { secret: 0 } }).toArray(),
    store.events
      .aggregate([
        { $match: { mode, received: { $gte: since } } },
        {
          $group: {
            _id: '$endpointId',
            total: { $sum: 1 },
            delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
            queued: { $sum: { $cond: [{ $eq: ['$status', 'queued'] }, 1, 0] } },
            duplicates: { $sum: { $cond: [{ $eq: ['$status', 'duplicate'] }, 1, 0] } },
            latency: { $avg: '$duration' },
            slowest: { $max: '$duration' },
            recovered: {
              $sum: {
                $cond: [{ $and: [{ $eq: ['$status', 'delivered'] }, { $gt: ['$runAttempt', 1] }] }, 1, 0],
              },
            },
            lastSuccess: {
              $max: {
                $cond: [{ $eq: ['$status', 'delivered'] }, { $arrayElemAt: ['$attempts.at', -1] }, null],
              },
            },
          },
        },
      ])
      .toArray(),
    store.circuits.find({ mode }).toArray(),
  ])
  return endpoints.map((ep) => {
    const target = mode === 'demo' ? 'Sandbox' : ep.target
    const circuit = states.find((s) => s.endpointId === ep._id && s.target === target)
    const stats = groups.find((g) => g._id === ep._id) || {
      total: 0,
      delivered: 0,
      failed: 0,
      duplicates: 0,
      queued: 0,
      recovered: 0,
    }
    const completed = stats.delivered + stats.failed
    const rate = completed ? (100 * stats.delivered) / completed : null
    const state = circuit?.until && circuit.until <= new Date() ? 'half-open' : circuit?.state || 'closed'
    const grade =
      state === 'open'
        ? 'Critical'
        : state === 'half-open'
          ? 'Probing'
          : rate === null
            ? 'No data'
            : rate < 80
              ? 'Critical'
              : rate < 95 || circuit?.streak || stats.latency > 1000
                ? 'Degraded'
                : 'Healthy'
    return {
      ...stats,
      _id: ep._id,
      name: ep.name,
      slug: ep.slug,
      enabled: ep.enabled,
      target,
      rate,
      grade,
      state,
      streak: circuit?.streak || 0,
      until: circuit?.until,
      threshold: ep.threshold ?? 3,
    }
  })
}
