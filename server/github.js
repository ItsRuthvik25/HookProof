import { createHmac } from 'node:crypto'
import { identifier, matches, problem } from './validation.js'

// Hash the unmodified request bytes before parsing. Re-serializing JSON changes the signature.
export function validSignature(secret, raw, header) {
  if (!secret || !Buffer.isBuffer(raw)) return false
  const digest = createHmac('sha256', secret).update(raw).digest('hex')
  return matches('sha256=' + digest, header)
}

export function githubEvent(req) {
  if (!validSignature(req.ep.secret, req.body, req.get('x-hub-signature-256')))
    throw problem(401, 'Invalid GitHub signature.')
  const eventId = identifier.parse(req.get('x-github-delivery'))
  const type = identifier.parse(req.get('x-github-event'))
  const body = req.body.toString('utf8')
  let data
  try {
    data = JSON.parse(body)
  } catch {
    throw problem(400, 'Invalid GitHub JSON.')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw problem(400, 'Expected an object.')
  const label = (value) => (typeof value === 'string' ? value.slice(0, 180) : null)
  const repository = label(data.repository?.full_name)
  if (req.ep.repository && repository?.toLowerCase() !== req.ep.repository.toLowerCase())
    throw problem(403, 'Unexpected repository.')
  return {
    eventId,
    type,
    body,
    github: {
      repository,
      actor: label(data.sender?.login),
      action: label(data.action),
      ref: label(data.ref),
      commit: label(data.after),
    },
  }
}
