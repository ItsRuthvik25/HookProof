import { randomUUID } from 'node:crypto'
import { circuitId } from './monitor.js'

export async function audit(store, action, subject, mode = 'workspace', actor = 'Operator') {
  await store.audit.insertOne({ _id: randomUUID(), at: new Date(), action, subject, mode, actor })
}
export const stage = (kind, label, at = new Date()) => ({ kind, label, at })
export const tracePush = (...steps) => ({ $each: steps, $slice: -100 })
export function reason(e, attempt) {
  if (e.scenario === 'failure') return 'Forced sandbox failure'
  if (!attempt.code) return 'Receiver unavailable'
  if (attempt.code === 429) return 'Rate limited'
  if (attempt.code >= 500) return 'Receiver error'
  if (attempt.code >= 400) return 'Request rejected'
  return 'Unexpected response'
}

// Called inside the per-circuit worker lock. Keep only one unresolved incident for a target.
export async function incidentOutcome(store, e, status, attempt) {
  if (status === 'queued') return
  const key = circuitId(e),
    now = new Date()
  const { incidents, events } = store
  if (status === 'failed') {
    const incident = await incidents.findOneAndUpdate(
      { key, active: true },
      {
        $setOnInsert: {
          _id: randomUUID(),
          mode: e.mode,
          endpointId: e.endpointId,
          slug: e.slug,
          target: e.target,
          opened: now,
          state: 'Detected',
          severity: 'Medium',
          notes: [],
        },
        $inc: { failures: 1 },
        $set: { updated: now, lastFailure: now, code: attempt.code, reason: reason(e, attempt) },
        $addToSet: { receipts: e._id },
      },
      { upsert: true, returnDocument: 'after' }
    )
    const updates = {}
    if (incident.failures >= 3) updates.severity = 'Critical'
    else if (incident.failures === 2) updates.severity = 'High'
    if (incident.state === 'Monitoring') updates.state = 'Investigating'
    if (Object.keys(updates).length)
      await incidents.updateOne({ _id: incident._id, active: true }, { $set: updates })
    await events.updateOne({ _id: e._id }, { $set: { incidentId: incident._id } })
    if (incident.failures === 1) await audit(store, 'Incident detected', e.slug, e.mode, 'Worker')
  } else {
    const changed = await incidents.updateOne(
      { key, active: true, state: { $ne: 'Monitoring' } },
      { $set: { state: 'Monitoring', recovered: now, updated: now } }
    )
    if (changed.modifiedCount) await audit(store, 'Recovery observed', e.slug, e.mode, 'Worker')
  }
}
