import { useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, Clock, ShieldCheck, TriangleAlert } from 'lucide-react'
import { api, Modal, Pending, Blank, useData, time, relative, format, Select } from './common'

const countText = (n, singular) => n + ' ' + singular + (n === 1 ? '' : 's')
const duration = (ms) =>
  ms == null
    ? '—'
    : ms >= 3600000
      ? (ms / 3600000).toFixed(1) + ' h'
      : ms >= 60000
        ? Math.round(ms / 60000) + ' min'
        : Math.round(ms / 1000) + ' s'
function Pager({ page, set, total, size }) {
  return (
    <footer className="pagination row spread">
      <span>{format(total)} records</span>
      <div className="row">
        <button
          className="icon"
          aria-label="Previous page"
          disabled={page === 1}
          onClick={() => set(page - 1)}
        >
          <ChevronLeft size={15} />
        </button>
        Page {page}
        <button
          className="icon"
          aria-label="Next page"
          disabled={page * size >= total}
          onClick={() => set(page + 1)}
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </footer>
  )
}
export function Audit({ revision }) {
  const [page, set] = useState(1)
  const { data, error } = useData('/audit?page=' + page, revision)
  if (!data) return <Pending error={error} />
  return (
    <section className="panel audit">
      <header className="row spread wrap">
        <h2>Workspace activity</h2>
        <span className="subtle">All modes · 90 days</span>
      </header>
      {data.items.length ? (
        data.items.map((item) => (
          <article key={item._id} className="row">
            <ShieldCheck size={17} />
            <div>
              <b>{item.action}</b>
              <small>
                {item.actor} · {item.mode}
              </small>
            </div>
            <code>{item.subject}</code>
            <time>{time(item.at)}</time>
          </article>
        ))
      ) : (
        <Blank title="No recorded actions" text="New operator actions will appear here." />
      )}
      <Pager page={page} set={set} total={data.total} size={25} />
    </section>
  )
}
export function Anomalies({ signals, go }) {
  const [filter, set] = useState('all')
  const { data, error } = signals
  if (!data) return <Pending error={error} />
  const flagged = data.items.filter((s) => s.flagged)
  const rows =
    filter === 'all'
      ? data.items
      : filter === 'alerts'
        ? flagged
        : data.items.filter((s) => s.endpointId === filter)
  return (
    <>
      <div className="panel summary-strip row spread">
        <div>
          <h2>
            {flagged.length} active {flagged.length === 1 ? 'signal' : 'signals'}
          </h2>
          <p>Last 5 minutes against 12 previous five-minute windows</p>
        </div>
        <Select
          label="Show signals"
          value={filter}
          options={{
            all: 'All endpoints',
            alerts: 'Flagged only',
            ...Object.fromEntries(data.items.map((s) => [s.endpointId, s.slug])),
          }}
          onChange={set}
        />
      </div>
      {!rows.length && (
        <section className="panel">
          <Blank
            title={filter === 'alerts' ? 'No spikes detected' : 'Waiting for traffic'}
            text="Signals need six populated historical windows. Use the simulator to create demo activity."
          >
            <button onClick={() => go('playground')}>Open playground</button>
          </Blank>
        </section>
      )}
      <div className="endpoints anomalies">
        {rows.map((s) => {
          const max = Math.max(1, ...s.values, s.limit || 0)
          const value = (n) =>
            n == null ? '—' : Number(n.toFixed(1)) + (s.unit === '%' ? '%' : ' ' + s.unit)
          const learning = s.baseline === null
          return (
            <article key={s.endpointId + s.key} className="panel padded">
              <div className="row spread">
                <span className="mono">/{s.slug}</span>
                <span
                  className={
                    'badge ' + (s.flagged ? 'failed' : learning || s.current === null ? 'stale' : 'delivered')
                  }
                >
                  {s.flagged
                    ? 'Spike'
                    : learning
                      ? 'Learning · ' + s.samples + '/6'
                      : s.current === null
                        ? 'Idle'
                        : 'Normal'}
                </span>
              </div>
              <div className="row spread">
                <h2>{s.label}</h2>
                <b>{value(s.current)}</b>
              </div>
              <div
                className={'bars ' + (s.flagged ? 'flagged' : '')}
                role="img"
                aria-label={'Five-minute windows ' + s.values.map(value).join(', ')}
              >
                {s.values.map((v, i) => (
                  <i
                    key={i}
                    style={{ height: v === null ? 0 : Math.max(3, (v * 100) / max) + '%' }}
                    title={(i === 12 ? 'Current window' : (12 - i) * 5 + ' min ago') + ' · ' + value(v)}
                  />
                ))}
                {s.limit !== null && <em style={{ bottom: (s.limit / max) * 100 + '%' }} />}
              </div>
              <p>
                Baseline {value(s.baseline)} · Alert above {value(s.limit)}
              </p>
              <button
                className="quiet link"
                onClick={() => go('events', { endpointId: s.endpointId, range: '1h' })}
              >
                Explore events <ArrowRight size={14} />
              </button>
            </article>
          )
        })}
      </div>
      <p className="subtle">
        A spike must exceed the historical mean by both three standard deviations and a minimum change. Empty
        windows are excluded. These signals describe recent traffic and do not predict future failures.
      </p>
    </>
  )
}

function IncidentDialog({ item, close, inspect, refresh }) {
  const [state, set] = useState(item.state === 'Detected' ? 'Investigating' : item.state)
  const [message, edit] = useState('')
  const [error, warn] = useState(''),
    [busy, pending] = useState(false)
  async function save() {
    pending(true)
    try {
      await api('/incidents/' + item._id, 'PATCH', { state, message })
      refresh()
      close()
    } catch (e) {
      warn(e.message)
    } finally {
      pending(false)
    }
  }
  return (
    <Modal title={'Incident · /' + item.slug} close={close} wide>
      <div className="modal-body stack">
        <div className="notice">
          {countText(item.failures, 'failed run')} · {item.reason} ·{' '}
          {item.code ? 'HTTP ' + item.code : 'No HTTP response'}
          <p>
            Opened {time(item.opened)} · {item.target}
          </p>
        </div>
        <div>
          <h3>Affected events</h3>
          <div className="incident-links">
            {item.receipts
              .slice()
              .reverse()
              .map((id) => (
                <button key={id} className="quiet link" onClick={() => inspect(id)}>
                  Inspect {id.slice(0, 8)} <ArrowRight size={15} />
                </button>
              ))}
          </div>
        </div>
        {item.notes.map((n, i) => (
          <div key={i} className="case-note">
            <small>
              {time(n.at)} · {n.state}
            </small>
            <p>{n.message || 'Status updated'}</p>
          </div>
        ))}
        {item.active && (
          <>
            <label>
              Status
              <select value={state} onChange={(e) => set(e.target.value)}>
                {['Investigating', 'Identified', 'Monitoring', 'Resolved'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              Investigation or resolution note
              <textarea
                rows={3}
                value={message}
                onChange={(e) => edit(e.target.value)}
                maxLength={500}
                placeholder="What happened and what did you check?"
              />
            </label>
            <p>
              Resolving an incident closes the investigation. Failed records remain in the recovery queue
              until handled separately.
            </p>
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>
      {item.active && (
        <footer className="modal-foot row end">
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={busy} onClick={save}>
            Save update
          </button>
        </footer>
      )}
    </Modal>
  )
}
export function Incidents({ mode, revision, refresh, inspect, go }) {
  const [id, select] = useState('')
  const [filter, set] = useState('open')
  const [page, turn] = useState(1)
  const { data, error } = useData('/incidents?mode=' + mode + '&view=' + filter + '&page=' + page, revision)
  if (!data) return <Pending error={error} />
  const rows = data.items
  const selected = data.items.find((i) => i._id === id)
  return (
    <>
      <section className="panel summary-strip row spread">
        <div>
          <h2>{countText(data.open, 'open incident')}</h2>
          <p>Mean time to resolve · {duration(data.mttr)}</p>
        </div>
        <Select
          label="Filter incidents"
          value={filter}
          options={{ open: 'Open', resolved: 'Resolved', all: 'All incidents' }}
          onChange={(value) => {
            set(value)
            turn(1)
          }}
        />
      </section>
      <section className="panel queues">
        {!rows.length ? (
          <Blank
            title="No matching incidents"
            text="New terminal failures are grouped by endpoint and destination."
          >
            <button onClick={() => go('playground')}>Open playground</button>
          </Blank>
        ) : (
          rows.map((i) => (
            <article className="row" key={i._id}>
              <div className={'case-icon ' + (i.active ? 'failed' : 'delivered')}>
                {i.active ? <TriangleAlert size={18} /> : <ShieldCheck size={19} />}
              </div>
              <div className="case-meta">
                <b>
                  {i.reason} · /{i.slug}
                </b>
                <p>
                  {countText(i.failures, 'failed run')} · {countText(i.receipts.length, 'event')} ·{' '}
                  {duration(+new Date(i.closed || Date.now()) - new Date(i.opened))}
                </p>
              </div>
              <span
                className={
                  'badge ' + (i.active ? (i.severity === 'Critical' ? 'failed' : 'duplicate') : 'delivered')
                }
              >
                {i.state}
              </span>
              <small>{i.severity} severity</small>
              <button onClick={() => select(i._id)}>
                {i.active ? 'Investigate' : 'View details'}
                <ArrowRight size={15} />
              </button>
            </article>
          ))
        )}
        {(data.total > 20 || page > 1) && <Pager page={page} set={turn} total={data.total} size={20} />}
      </section>
      {selected && (
        <IncidentDialog item={selected} close={() => select('')} inspect={inspect} refresh={refresh} />
      )}
    </>
  )
}

function Review({ item, close, refresh }) {
  const [state, set] = useState(item.dead.state)
  const [priority, rank] = useState(item.dead.priority)
  const [message, edit] = useState(item.dead.note)
  const [minutes, delay] = useState(15)
  const [error, warn] = useState(''),
    [busy, pending] = useState(false)
  const schedule = state === 'Schedule'
  async function save() {
    pending(true)
    try {
      await api(
        '/dead/' + item._id + (schedule ? '/schedule' : ''),
        schedule ? 'POST' : 'PATCH',
        schedule ? { minutes: Number(minutes) } : { state, priority, message }
      )
      refresh()
      close()
    } catch (e) {
      warn(e.message)
    } finally {
      pending(false)
    }
  }
  return (
    <Modal title="Review dead letter" close={close}>
      <div className="modal-body stack">
        <p>
          {item.type} · {item.dead.reason} · {countText(item.runAttempt, 'attempt')}
        </p>
        <label>
          Queue action
          <select value={state} onChange={(e) => set(e.target.value)}>
            <option value="Waiting">Ready for replay</option>
            <option value="Quarantined">Quarantine</option>
            <option value="Archived">Archive</option>
            {item.dead.state === 'Waiting' && <option value="Schedule">Schedule replay</option>}
          </select>
        </label>
        {schedule ? (
          <>
            <label>
              Replay in minutes
              <input
                value={minutes}
                type="number"
                min="1"
                max="10080"
                onChange={(e) => delay(e.target.value)}
              />
            </label>
            <p>
              Send again to {item.target}. External actions may repeat. The worker must be running for
              delivery.
            </p>
          </>
        ) : (
          <>
            <label>
              Priority
              <select value={priority} onChange={(e) => rank(e.target.value)}>
                <option>Normal</option>
                <option>High</option>
              </select>
            </label>
            <label>
              Review note
              <textarea rows="4" value={message} maxLength={500} onChange={(e) => edit(e.target.value)} />
            </label>
            <p>Quarantined and archived events cannot be replayed until returned to Waiting.</p>
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>
      <footer className="modal-foot row end">
        <button onClick={close}>Cancel</button>
        <button className="primary" disabled={busy} onClick={save}>
          {schedule ? 'Confirm schedule' : 'Save review'}
        </button>
      </footer>
    </Modal>
  )
}
export function DeadLetters({ mode, revision, refresh, inspect, replay }) {
  const [state, set] = useState('Waiting'),
    [item, select] = useState(null),
    [page, turn] = useState(1)
  const { data, error } = useData('/dead?mode=' + mode + '&state=' + state + '&page=' + page, revision)
  return (
    <section className="panel queues">
      <header className="row spread wrap">
        <h2>Recovery queue</h2>
        <Select
          label="Queue state"
          value={state}
          options={Object.fromEntries(
            ['Waiting', 'Quarantined', 'Archived', 'Scheduled', 'Recovered'].map((k) => [k, k])
          )}
          onChange={(s) => {
            set(s)
            turn(1)
          }}
        />
      </header>
      {!data ? (
        <Pending error={error} />
      ) : !data.items.length ? (
        <Blank
          title="No matches in this queue"
          text="New terminal failures enter Waiting after automatic delivery stops."
        />
      ) : (
        data.items.map((e) => (
          <article className="row" key={e._id}>
            <div className={'case-icon ' + (state === 'Recovered' ? 'delivered' : 'queued')}>
              <Clock size={19} />
            </div>
            <div className="case-meta">
              <button className="quiet link" onClick={() => inspect(e._id)}>
                {e.type} · /{e.slug}
              </button>
              <p>
                {e.dead.reason} ·{' '}
                {state === 'Recovered'
                  ? 'Recovered'
                  : state === 'Scheduled'
                    ? 'Replay due'
                    : e.dead.exhausted
                      ? 'Retries exhausted'
                      : 'Delivery stopped'}{' '}
                · {state === 'Scheduled' ? time(e.due) : relative(e.dead.at)}
              </p>
              {e.dead.note && <p>{e.dead.note}</p>}
            </div>
            <small>{e.dead.priority} priority</small>
            {!['Scheduled', 'Recovered'].includes(state) && <button onClick={() => select(e)}>Review</button>}
            {state === 'Waiting' && <button onClick={() => replay(e)}>Replay</button>}
          </article>
        ))
      )}
      {data && <Pager page={page} set={turn} total={data.total} size={20} />}
      {item && <Review item={item} close={() => select(null)} refresh={refresh} />}
    </section>
  )
}
