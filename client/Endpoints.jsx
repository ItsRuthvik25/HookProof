import { useState } from 'react'
import { Pencil, Trash2, KeyRound, EyeOff, ArrowRight } from 'lucide-react'
import { api, Brand, CopyButton, Blank, Modal, Snippet, useData, Pending } from './common'

export function EndpointForm({ initial, targets, close, saved }) {
  const [error, warn] = useState('')
  const [busy, pending] = useState(false)
  async function submit(event) {
    event.preventDefault()
    const body = Object.fromEntries(new FormData(event.target))
    body.enabled = body.enabled === 'on'
    body.retries = Number(body.retries)
    pending(true)
    try {
      await api('/endpoints' + (initial ? '/' + initial._id : ''), initial ? 'PUT' : 'POST', body)
      saved(initial ? 'Endpoint updated' : 'Endpoint created')
    } catch (err) {
      warn(err.message)
    } finally {
      pending(false)
    }
  }
  return (
    <Modal title={initial ? 'Edit endpoint' : 'New endpoint'} close={close}>
      <form onSubmit={submit}>
        <div className="modal-body stack">
          <label>
            Name
            <input
              name="name"
              placeholder="Order service"
              required
              minLength={2}
              maxLength={48}
              defaultValue={initial?.name}
            />
          </label>
          <label>
            Endpoint path
            <div className="prefix">
              <span>/hooks/</span>
              <input
                name="slug"
                required
                placeholder="order-service"
                maxLength={48}
                defaultValue={initial?.slug}
              />
            </div>
          </label>
          <div className="pair">
            <label>
              Destination
              <select name="target" defaultValue={initial?.target}>
                {targets.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label>
              Automatic retries
              <select name="retries" defaultValue={initial?.retries ?? 2}>
                {[0, 1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n || 'Off'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="check">
            <input name="enabled" type="checkbox" defaultChecked={initial?.enabled ?? true} />
            Accept incoming events
          </label>
          <p>
            Sandbox delivers locally. Add trusted HTTPS destinations through FORWARD_TARGETS in the server
            environment.
          </p>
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
            {initial ? 'Save changes' : 'Create endpoint'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function Secret({ id }) {
  const { data, error } = useData('/endpoints/' + id + '/secret')
  return data ? (
    <div className="snippet">
      <CopyButton value={data.secret} label="Copy secret" />
      <pre>{data.secret}</pre>
    </div>
  ) : (
    <Pending error={error} />
  )
}

function EndpointCard({ ep, edit, remove, browse }) {
  const [show, reveal] = useState(false)
  const url = location.origin + '/hooks/' + ep.slug
  return (
    <article className="panel endpoint">
      <div className="row spread">
        <div className="row">
          <Brand source={ep.name} />
          <h2>{ep.name}</h2>
        </div>
        <span className={'badge ' + (ep.enabled ? 'delivered' : 'stale')}>
          <i />
          {ep.enabled ? 'Active' : 'Paused'}
        </span>
      </div>
      <div className="row address">
        <strong>POST</strong>
        <span className="mono" title={url}>
          {url}
        </span>
        <CopyButton value={url} label="Copy endpoint URL" />
      </div>
      <p>
        {ep.target} · {ep.retries} automatic {ep.retries === 1 ? 'retry' : 'retries'}
      </p>
      {show && <Secret id={ep._id} />}
      <footer className="row">
        <button className="quiet" onClick={() => reveal(!show)}>
          {show ? <EyeOff size={15} /> : <KeyRound size={15} />}
          {show ? 'Hide secret' : 'Show secret'}
        </button>
        <button
          className="icon quiet"
          title="Edit endpoint"
          aria-label={'Edit ' + ep.name}
          onClick={() => edit(ep)}
        >
          <Pencil size={16} />
        </button>
        <button
          className="icon quiet trash"
          title="Delete endpoint"
          aria-label={'Delete ' + ep.name}
          onClick={() => remove(ep)}
        >
          <Trash2 size={16} />
        </button>
        <button className="quiet link" onClick={() => browse(ep._id)}>
          Events
          <ArrowRight size={15} />
        </button>
      </footer>
    </article>
  )
}

export function Endpoints({ endpoints, ...actions }) {
  return endpoints.length ? (
    <div className="endpoints">
      {endpoints.map((ep) => (
        <EndpointCard key={ep._id} ep={ep} {...actions} />
      ))}
    </div>
  ) : (
    <section className="panel">
      <Blank title="Create your first endpoint" text="Choose New endpoint to start receiving webhooks." />
    </section>
  )
}

export function Guide({ endpoints, open }) {
  const sample = endpoints.find((e) => e.enabled)
  const url = location.origin + '/hooks/' + (sample?.slug || 'example')
  return (
    <section className="panel guide stack">
      <h2>1. Choose an endpoint</h2>
      <p>
        Open Endpoints and copy the URL and secret of an active receiver. Use a Sandbox destination while
        testing. It receives real HTTP requests locally.
      </p>
      <button className="link quiet" onClick={open}>
        Manage endpoints <ArrowRight size={15} />
      </button>
      <h2>2. Send a JSON event</h2>
      <p>
        Replace YOUR_SECRET with the endpoint secret. Run this in Bash or Git Bash. Each new event needs its
        own ID.
      </p>
      <Snippet
        text={[
          'curl -i -X POST ' + url,
          '  -H "Content-Type: application/json"',
          '  -H "X-HookProof-Secret: YOUR_SECRET"',
          '  -H "X-Event-Id: order_42"',
          '  -H "X-Event-Type: order.paid"',
          '  -d \'{"order":42,"currency":"INR","amount":1499}\'',
        ].join(' ' + String.fromCharCode(92, 10))}
      />
      <p>
        First receipt returns 202 and a record ID. Send the same ID again to receive 200 with the original
        record ID. The event log keeps both receipts.
      </p>
      <h2>3. Test ordering and retries</h2>
      <p>
        Pass X-Stream-Id and X-Sequence together to track an ordered stream. Each new event in that stream
        must have a higher sequence. Late events stay in the log without reaching the destination.
      </p>
      <p>
        Connection errors, HTTP 408, 429 and 5xx can retry after 2, 4 and 8 seconds. Use the simulator for
        controlled failures. Replay keeps the same idempotency key and records another attempt.
      </p>
      <h2>4. Connect a service</h2>
      <p>
        Set FORWARD_TARGETS to a JSON map of trusted HTTPS destinations in the server environment, restart and
        select a destination in the endpoint editor. Send only synthetic data while testing. Payloads and
        response previews are stored in MongoDB.
      </p>
    </section>
  )
}
