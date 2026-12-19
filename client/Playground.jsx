import { useState } from 'react'
import { ArrowRight, Send, Save, Trash2, RefreshCw } from 'lucide-react'
import { api, Blank, Snippet, Status, useData, pretty, relative, Pending } from './common'

const newId = () => 'test_' + crypto.randomUUID().slice(0, 12)
const json = (v) => JSON.stringify(v, null, 2)
function readObject(text, name) {
  let value
  try {
    value = JSON.parse(text)
  } catch {
    throw Error('Check JSON syntax in ' + name + '.')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Use a JSON object in ' + name + '.')
  return value
}
function Result({ id, revision, inspect, flow }) {
  const { data, error } = useData('/events/' + id, revision)
  if (!data) return <Pending error={error} />
  const a = data.attempts.at(-1)
  return (
    <div className="result">
      <div className="row spread">
        <Status status={data.status} />
        <small>{data.original ? '202 Accepted' : '200 Duplicate'}</small>
      </div>
      <p className="mono">{data.eventId}</p>
      {a ? (
        <>
          <p>
            Sandbox · {a.code ? 'HTTP ' + a.code : 'No response'} · {a.duration} ms
          </p>
          <Snippet text={pretty(a.body)} />
        </>
      ) : (
        <p>{data.original ? 'Awaiting the local receiver.' : 'The existing ID blocked a second delivery.'}</p>
      )}
      <div className="row wrap">
        <button className="quiet link" onClick={() => inspect(id)}>
          Inspect receipt
        </button>
        <button className="quiet link" onClick={flow}>
          View flow <ArrowRight size={14} />
        </button>
      </div>
    </div>
  )
}
export function Playground({ revision, refresh, endpoints, inspect, go, activate }) {
  const active = endpoints.filter((e) => e.enabled)
  const [name, setName] = useState('')
  const [form, set] = useState(() => ({
    endpointId: '',
    type: 'order.created',
    eventId: newId(),
    payload: json({ orderId: 3104, amount: 1499, currency: 'INR' }),
    headers: json({ 'X-Test-Source': 'playground' }),
    code: 200,
    delay: 300,
  }))
  const [actionInProgress, pending] = useState(null),
    [err, warn] = useState(''),
    [result, show] = useState(null),
    [curl, preview] = useState('')
  const templates = useData('/templates', revision)
  const history = useData('/playground', revision)
  const field = (k) => ({
    value: form[k],
    onChange: (e) => {
      set({ ...form, [k]: e.target.value })
      preview('')
      warn('')
    },
  })
  const endpointId = form.endpointId || active[0]?._id
  function load(request) {
    set({
      ...request,
      endpointId: active.some((e) => e._id === request.endpointId) ? request.endpointId : active[0]?._id,
      headers: json(request.headers || {}),
      payload: json(request.payload),
    })
    preview('')
    warn('')
    show(null)
  }
  async function run(action) {
    warn('')
    pending(action)
    try {
      const request = {
        ...form,
        endpointId,
        payload: readObject(form.payload, 'body'),
        headers: readObject(form.headers, 'headers'),
        code: Number(form.code),
        delay: Number(form.delay),
      }
      if (action === 'template') {
        if (!name.trim()) throw Error('Give the template a name first.')
        await api('/templates', 'POST', { name, request })
        setName('')
      } else if (action === 'curl') {
        const safe = await api('/playground/preview', 'POST', request)
        const quote = (v) => "'" + v.replaceAll("'", "'\\''") + "'"
        preview(
          'curl -i -X POST ' +
            quote(location.origin + '/api/playground') +
            ' -H "Content-Type: application/json" --data-raw ' +
            quote(JSON.stringify(safe))
        )
      } else {
        const res = await api('/playground', 'POST', request)
        activate()
        show(res.id)
      }
      refresh()
    } catch (e) {
      warn(e.message)
    } finally {
      pending(null)
    }
  }
  if (!active.length)
    return (
      <section className="panel">
        <Blank title="Choose a receiver" text="Create an endpoint or enable one to start testing.">
          <button onClick={() => go('endpoints')}>Manage endpoints</button>
        </Blank>
      </section>
    )
  return (
    <div className="split-grid play-grid">
      <section className="panel">
        <header className="row spread">
          <h2>Request builder</h2>
          <span className="badge queued">Demo only</span>
        </header>
        <div className="padded stack">
          <p>
            Send a real POST to the local sandbox. Reuse an ID to test duplicate protection. Use synthetic
            data.
          </p>
          <div className="row wrap">
            <button
              className="quiet link"
              onClick={() =>
                load({
                  endpointId: active.find((e) => e._id === endpointId)?._id || active[0]._id,
                  type: 'order.rejected',
                  eventId: newId(),
                  payload: { orderId: 3104, amount: -100, currency: 'INR', email: 'buyer@example.org' },
                  headers: { 'X-Test-Source': 'demo' },
                  code: 422,
                  delay: 200,
                })
              }
            >
              Load failure example <ArrowRight size={14} />
            </button>
          </div>
          <label>
            Endpoint
            <select {...field('endpointId')} value={endpointId}>
              {active.map((e) => (
                <option key={e._id} value={e._id}>
                  {e.name} · /hooks/{e.slug}
                </option>
              ))}
            </select>
          </label>
          <div className="pair">
            <label>
              Event type
              <input {...field('type')} />
            </label>
            <label>
              Event ID
              <div className="row">
                <input aria-label="Playground ID" {...field('eventId')} />
                <button
                  title="New ID"
                  className="icon"
                  onClick={() => {
                    set({ ...form, eventId: newId() })
                    preview('')
                  }}
                >
                  <RefreshCw size={16} />
                </button>
              </div>
            </label>
          </div>
          <label>
            JSON body
            <textarea spellCheck={false} rows={6} {...field('payload')} />
          </label>
          <label>
            Custom X-Test- headers
            <textarea spellCheck={false} rows={3} {...field('headers')} />
          </label>
          <div className="pair">
            <label>
              Sandbox HTTP status
              <select {...field('code')}>
                {[200, 201, 202, 400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504].map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </select>
            </label>
            <label>
              Delay in ms (0–2500)
              <input type="number" min="0" max="2500" {...field('delay')} />
            </label>
          </div>
          {err && (
            <p role="alert" className="error">
              {err}
            </p>
          )}
          <div className="row spread wrap">
            <button disabled={actionInProgress !== null} onClick={() => run('curl')}>
              {actionInProgress === 'curl' ? 'Generating…' : 'Generate cURL'}
            </button>
            <button className="primary" disabled={actionInProgress !== null} onClick={() => run('send')}>
              <Send size={16} />
              {actionInProgress === 'send' ? 'Sending…' : 'Send request'}
            </button>
          </div>
          {curl && (
            <>
              <p>Bash · Known sensitive fields masked. Requires an operator session on a protected server.</p>
              <Snippet text={curl} />
            </>
          )}
          <div className="row">
            <input
              aria-label="Template name"
              placeholder="Template name"
              value={name}
              maxLength={50}
              onChange={(e) => setName(e.target.value)}
            />
            <button disabled={actionInProgress !== null} onClick={() => run('template')}>
              <Save size={16} />
              {actionInProgress === 'template' ? 'Saving…' : 'Save template'}
            </button>
          </div>
        </div>
      </section>
      <div className="stack">
        <section className="panel">
          <header>
            <h2>Response</h2>
          </header>
          {result ? (
            <Result
              id={result}
              revision={revision}
              inspect={inspect}
              flow={() => {
                activate()
                go('flow', { pin: result })
              }}
            />
          ) : (
            <p className="padded">Send a request to inspect the receipt and downstream response here.</p>
          )}
        </section>
        <section className="panel">
          <header>
            <h2>Saved templates</h2>
          </header>
          {!templates.data?.items.length && (
            <p className="padded">{templates.error || 'Save a request to use it again.'}</p>
          )}
          <div className="scroll-section">
            {templates.data?.items.map((t) => (
              <div className="row template" key={t._id}>
                <button className="quiet link" onClick={() => load({ ...t.request, eventId: newId() })}>
                  {t.name}
                </button>
                <button
                  className="quiet icon trash"
                  title="Delete template"
                  onClick={async () => {
                    try {
                      await api('/templates/' + t._id, 'DELETE')
                      refresh()
                    } catch (e) {
                      warn(e.message)
                    }
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        </section>
        <section className="panel">
          <header>
            <h2>Request history</h2>
          </header>
          {!history.data?.items.length && (
            <p className="padded">{history.error || 'Your last 12 playground requests will appear here.'}</p>
          )}
          <div className="scroll-section">
            {history.data?.items.map((e) => (
              <button
                className="pick-row"
                key={e._id}
                onClick={() => {
                  load({
                    eventId: e.eventId,
                    type: e.type,
                    endpointId: e.endpointId,
                    headers: e.testHeaders,
                    code: e.testCode,
                    delay: e.testDelay,
                    payload: JSON.parse(e.body),
                  })
                  show(e._id)
                }}
              >
                <span>
                  <b>{e.type}</b>
                  <small>
                    {e.eventId} · {relative(e.received)}
                  </small>
                </span>
                <Status status={e.status} />
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
