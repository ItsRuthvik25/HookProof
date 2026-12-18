import { useState } from 'react'
import { Send, FlaskConical } from 'lucide-react'
import { api, Blank, Modal } from './common'

const scenarios = {
  success: ['Successful delivery', 'Send once and receive an HTTP 200 response.'],
  failure: ['Failed delivery', 'Return HTTP 503 without retries. Replay manually to recover.'],
  duplicate: ['Duplicate burst', 'Send one ID five times. Deliver once and flag four duplicates.'],
  transient: ['Automatic retry', 'Fail once, then return HTTP 200 on the first retry.'],
  stale: ['Out-of-order events', 'Deliver sequence 2 first, then skip sequence 1 as stale.'],
}
const examples = {
  Stripe: ['payment_intent.succeeded', { amount: 249900, currency: 'inr', order_id: 'ORD-1024' }],
  GitHub: ['push', { repository: 'acme/storefront', ref: 'refs/heads/main' }],
  Shopify: ['orders.create', { order_id: 1042, total: 2499 }],
  Slack: ['message.created', { channel: 'engineering', text: 'Deploy complete' }],
  Linear: ['issue.created', { id: 'HP-48', title: 'Review incoming events' }],
}

export function Simulator({ endpoints, close, saved, create, initial }) {
  const active = endpoints.filter((e) => e.enabled)
  const [ep, choose] = useState(active.find((e) => e._id === initial?.endpointId) || active[0])
  const sample = (e) =>
    Object.hasOwn(examples, e?.name) ? examples[e.name] : ['test.received', { message: 'Hello, HookProof!' }]
  const [type, rename] = useState(initial?.type ?? sample(ep)[0])
  const [payload, edit] = useState(
    initial ? JSON.stringify(JSON.parse(initial.body), null, 2) : JSON.stringify(sample(ep)[1], null, 2)
  )
  const [scenario, select] = useState('success')
  const [error, warn] = useState('')
  const [busy, pending] = useState(false)
  async function send(event) {
    event.preventDefault()
    pending(true)
    warn('')
    try {
      const body = JSON.parse(payload)
      if (!body || Array.isArray(body) || typeof body !== 'object')
        throw new Error('Use a JSON object for the payload.')
      const result = await api('/simulate', 'POST', { endpointId: ep._id, type, scenario, payload: body })
      saved(
        result.id,
        scenario === 'duplicate' ? '1 original and 4 duplicates recorded' : 'Test events recorded'
      )
    } catch (err) {
      warn(err instanceof SyntaxError ? 'Invalid JSON. Check the payload and try again.' : err.message)
    } finally {
      pending(false)
    }
  }
  return (
    <Modal title="Send test event" close={close} wide>
      {!active.length ? (
        <Blank title="No active endpoints" text="Add or enable an endpoint to begin.">
          <button className="primary" onClick={create}>
            Manage endpoints
          </button>
        </Blank>
      ) : (
        <form onSubmit={send}>
          <div className="modal-body stack">
            <div className="notice row">
              <FlaskConical size={18} />
              Sending switches to Demo mode. Payloads go only to the local receiver.
            </div>
            <div className="pair">
              <label>
                Endpoint
                <select
                  value={ep._id}
                  onChange={(event) => {
                    const next = active.find((e) => e._id === event.target.value)
                    choose(next)
                    rename(sample(next)[0])
                    edit(JSON.stringify(sample(next)[1], null, 2))
                  }}
                >
                  {active.map((e) => (
                    <option key={e._id} value={e._id}>
                      {e.name} · /hooks/{e.slug}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Scenario
                <select value={scenario} onChange={(e) => select(e.target.value)}>
                  {Object.entries(scenarios).map(([key, [label]]) => (
                    <option value={key} key={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="scenario-help">
              {scenario === 'transient' && (!ep.retries || (ep.retryCodes && !ep.retryCodes.includes(503)))
                ? 'HTTP 503 retries are disabled on this endpoint. This test will fail.'
                : scenarios[scenario][1]}
            </p>
            <label>
              Event type
              <input required maxLength={120} value={type} onChange={(e) => rename(e.target.value)} />
            </label>
            <label>
              JSON payload
              <textarea
                aria-label="JSON payload"
                spellCheck="false"
                value={payload}
                onChange={(e) => edit(e.target.value)}
                required
                rows={7}
              />
            </label>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </div>
          <footer className="row end modal-foot">
            <button type="button" onClick={close}>
              Cancel
            </button>
            <button className="primary" disabled={busy}>
              <Send size={16} />
              {busy ? 'Sending…' : 'Send event'}
            </button>
          </footer>
        </form>
      )}
    </Modal>
  )
}
