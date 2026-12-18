import { useState } from 'react'
import { Github, Pencil, Trash2, KeyRound, EyeOff, ArrowRight } from 'lucide-react'
import { api, Brand, CopyButton, Blank, Modal, Snippet, useData, Pending } from './common'

export function EndpointForm({ initial, targets, close, saved, github, setup }) {
  const [provider, choose] = useState(initial?.provider || (github ? 'github' : 'generic'))
  const [error, warn] = useState('')
  const [busy, pending] = useState(false)
  async function submit(event) {
    event.preventDefault()
    const body = Object.fromEntries(new FormData(event.target))
    body.enabled = body.enabled === 'on'
    for (const key of ['retries', 'threshold', 'delay', 'maxDelay', 'cooldown', 'timeout'])
      body[key] = Number(body[key])
    if (body.retryCodes.trim() && !/^\s*[45]\d{2}(?:\s*,\s*[45]\d{2})*\s*$/.test(body.retryCodes))
      return warn('Use HTTP codes from 400 to 599 separated by commas.')
    body.retryCodes = body.retryCodes.trim() ? body.retryCodes.split(',').map(Number) : null
    pending(true)
    try {
      const ep = await api('/endpoints' + (initial ? '/' + initial._id : ''), initial ? 'PUT' : 'POST', body)
      if (provider === 'github' && initial?.provider !== 'github') return setup(ep)
      saved(initial ? 'Endpoint updated' : 'Endpoint created')
    } catch (err) {
      warn(err.message)
    } finally {
      pending(false)
    }
  }
  return (
    <Modal title={initial ? 'Edit endpoint' : 'New endpoint'} close={close} wide>
      <form onSubmit={submit}>
        <div className="modal-body stack">
          <label>
            Incoming format
            <select name="provider" value={provider} onChange={(e) => choose(e.target.value)}>
              <option value="generic">Generic JSON · Secret header</option>
              <option value="github">GitHub · Signed webhook</option>
            </select>
          </label>
          {initial && (initial.provider || 'generic') !== provider && (
            <p className="error">Changing provider rotates the secret. Update the sender after saving.</p>
          )}
          {provider === 'github' && (
            <label>
              Repository filter (optional)
              <input name="repository" defaultValue={initial?.repository} placeholder="owner/repository" />
            </label>
          )}
          <div className="pair">
            <label>
              Name
              <input
                name="name"
                placeholder="Order service"
                required
                minLength={2}
                maxLength={48}
                defaultValue={initial?.name ?? (github ? 'GitHub' : '')}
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
                  defaultValue={initial?.slug ?? (github ? 'github-live' : '')}
                />
              </div>
            </label>
          </div>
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
                {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>
                    {n || 'Off'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <details className="policy">
            <summary>Retry policy &amp; circuit breaker</summary>
            <div className="pair">
              <label>
                Retry strategy
                <select name="strategy" defaultValue={initial?.strategy || 'exponential'}>
                  <option value="exponential">Exponential</option>
                  <option value="linear">Linear</option>
                  <option value="fixed">Fixed</option>
                </select>
              </label>
              {[
                ['delay', 'First delay (s)', 2, 1, 300],
                ['maxDelay', 'Max delay (s)', 300, 1, 3600],
                ['timeout', 'Timeout (s)', 5, 1, 15],
                ['threshold', 'Open after failures', 3, 1, 20],
                ['cooldown', 'Cooldown (s)', 30, 5, 3600],
              ].map(([key, label, value, min, max]) => (
                <label key={key}>
                  {label}
                  <input
                    name={key}
                    type="number"
                    required
                    min={min}
                    max={max}
                    defaultValue={initial?.[key] ?? value}
                  />
                </label>
              ))}
            </div>
            <label>
              Retry HTTP codes
              <input
                name="retryCodes"
                placeholder="Default · 408, 429 and all 5xx"
                defaultValue={initial?.retryCodes?.join(', ')}
              />
            </label>
            <p>
              Connection errors also qualify. A failed run counts once after retries. The next queued delivery
              tests recovery after cooldown.
            </p>
          </details>
          <label className="check">
            <input name="enabled" type="checkbox" defaultChecked={initial?.enabled ?? true} />
            Accept incoming events
          </label>
          <p>
            Settings apply to both modes. Sandbox delivers locally. Add trusted HTTPS destinations through
            FORWARD_TARGETS in the server environment.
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

function EndpointCard({ ep, edit, remove, browse, setup }) {
  const [show, reveal] = useState(false)
  const [rotate, ask] = useState(false)
  const [error, warn] = useState('')
  async function changeSecret() {
    try {
      await api('/endpoints/' + ep._id + '/rotate', 'POST')
      reveal(false)
      ask(false)
    } catch (e) {
      warn(e.message)
    }
  }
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
        {ep.provider === 'github' ? 'GitHub HMAC' : 'Generic JSON'} · {ep.target} · {ep.retries} automatic{' '}
        {ep.retries === 1 ? 'retry' : 'retries'}
      </p>
      <div className="row spread ep-links">
        <span>
          {ep.strategy || 'Exponential'} · circuit at {ep.threshold ?? 3} failures
        </span>
        {ep.provider === 'github' && (
          <button className="quiet link" onClick={() => setup(ep)}>
            <Github size={15} />
            Setup
          </button>
        )}
      </div>
      {show && (
        <>
          <Secret id={ep._id} />
          <button className="quiet link" onClick={() => ask(true)}>
            Rotate secret
          </button>
        </>
      )}
      {rotate && (
        <Modal title="Rotate endpoint secret?" close={() => ask(false)}>
          <div className="modal-body">
            The current secret will stop working. Update the sender immediately after rotation.
            {error && <p className="error">{error}</p>}
          </div>
          <footer className="modal-foot row end">
            <button onClick={() => ask(false)}>Cancel</button>
            <button className="danger" onClick={changeSecret}>
              Rotate now
            </button>
          </footer>
        </Modal>
      )}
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
  const sample = endpoints.find((e) => e.enabled && e.provider !== 'github' && e.target === 'Sandbox')
  const url = location.origin + '/hooks/' + (sample?.slug || 'example')
  return (
    <section className="panel guide stack">
      {['127.0.0.1', 'localhost'].includes(location.hostname) && (
        <>
          <h2>Test Live mode on this computer</h2>
          <p>
            Keep HookProof running and use a second terminal in the project folder. This creates a dedicated
            Sandbox endpoint on first use, then sends a synthetic local.probe over HTTP. Open Live → Event log
            to see the receipt.
          </p>
          <Snippet text="npm run live:local" />
        </>
      )}
      <h2>Receive signed GitHub events</h2>
      <p>
        Choose GitHub as the incoming format of an endpoint. Open Setup on its card for a repository
        walkthrough. Live mode shows accepted requests, including GitHub ping deliveries.
      </p>
      <h2>1. Choose a generic JSON endpoint</h2>
      <p>
        Open Endpoints and copy the URL and secret of an active receiver. Use a Sandbox destination while
        testing. It receives real HTTP requests locally.
      </p>
      <button className="link quiet" onClick={open}>
        Manage endpoints <ArrowRight size={15} />
      </button>
      <h2>2. Send a JSON event</h2>
      <p>
        {sample
          ? 'Replace YOUR_SECRET with the endpoint secret.'
          : 'Create a generic Sandbox endpoint and replace the example path and secret.'}{' '}
        Run this in Bash or Git Bash. Each new event needs its own ID.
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
        By default, connection errors, HTTP 408, 429 and 5xx can retry with exponential backoff. Edit the
        endpoint to set the retry count and delays. Use the simulator for controlled failures. Replay keeps
        the same idempotency key and records another attempt.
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

export function GitHubSetup({ ep, close, openLog, revision }) {
  const latest = useData('/events?mode=live&endpointId=' + ep._id + '&size=1', revision)
  const receipt = latest.data?.items?.[0]
  const local =
    location.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  const [visible, show] = useState(false)
  return (
    <Modal title="Connect GitHub" close={close} wide>
      <div className="modal-body stack">
        <p>
          Open your repository on GitHub, then go to <b>Settings → Webhooks → Add webhook</b>.
        </p>
        <div>
          <h3>1. Payload URL</h3>
          <Snippet text={(local ? 'https://YOUR-PUBLIC-HOST' : location.origin) + '/hooks/' + ep.slug} />
          {local && (
            <p className="notice">
              Replace the placeholder with your public HTTPS receiver. GitHub cannot reach localhost. Keep
              dashboard access protected.
            </p>
          )}
        </div>
        <div>
          <h3>2. Content type and secret</h3>
          <p>Choose application/json. Copy the secret below into GitHub and keep SSL verification enabled.</p>
          <button className="quiet link" onClick={() => show(!visible)}>
            {visible ? 'Hide secret' : 'Reveal webhook secret'}
          </button>
          {visible && <Secret id={ep._id} />}
        </div>
        <div>
          <h3>3. Select events</h3>
          <p>
            Choose push, issues or pull requests. Save the active webhook and look for a signed ping in Live
            mode. {ep.repository && 'Only ' + ep.repository + ' is accepted.'}
          </p>
        </div>
        <div className="notice" role="status">
          {latest.error ||
            (!latest.data
              ? 'Checking deliveries…'
              : receipt?.github
                ? 'Verified signature · ' + receipt.type + ' · ' + new Date(receipt.received).toLocaleString()
                : 'Waiting for the first signed delivery.')}
        </div>
        <a
          className="quiet link"
          href="https://docs.github.com/en/webhooks/using-webhooks/creating-webhooks"
          target="_blank"
          rel="noreferrer"
        >
          GitHub webhook guide ↗
        </a>
      </div>
      <footer className="modal-foot row end">
        <button onClick={close}>Close</button>
        <button className="primary" onClick={openLog}>
          View live events
        </button>
      </footer>
    </Modal>
  )
}
