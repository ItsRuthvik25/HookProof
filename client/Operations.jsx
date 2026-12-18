import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCheck,
  ChartNoAxesCombined,
  Download,
  GitCompareArrows,
  Github,
  FlaskConical,
  Printer,
  Radio,
  ShieldCheck,
  Webhook,
  CheckCircle2,
  RotateCcw,
} from 'lucide-react'
import { api, Brand, Modal, Pending, Blank, relative, time, useData, ranges } from './common'
import { differences, diagnose } from './analysis'

export function Welcome({ connect, demo, guide }) {
  return (
    <section className="panel welcome">
      <div>
        <div className="eyebrow">
          <Radio size={16} /> Live receiver
        </div>
        <h2>Ready for live webhooks</h2>
        <p>No incoming requests in this period. Connect a repository or send JSON to an endpoint.</p>
        <div className="row wrap">
          <button className="primary" onClick={connect}>
            <Github size={16} />
            Connect GitHub
          </button>
          <button onClick={guide}>
            API guide <ArrowRight size={15} />
          </button>
        </div>
      </div>
      <div className="flow">
        <div className="flow-icons">
          <span>
            <Github />
          </span>
          <i />
          <span className="middle">
            <Webhook />
          </span>
          <i />
          <span>
            <ChartNoAxesCombined />
          </span>
        </div>
        <div className="flow-caption">
          Sender <span>HookProof</span> Monitor
        </div>
      </div>
      <footer className="row">
        <FlaskConical size={17} />
        Explore sample activity and try a failure safely.
        <button className="quiet link" onClick={demo}>
          Open demo
          <ArrowRight size={15} />
        </button>
      </footer>
    </section>
  )
}

function exportRows(rows, mode, range) {
  const safe = (v) => {
    const t = String(v ?? '')
    return '"' + (/^[=+@\-\s]/.test(t) ? "'" : '') + t.replaceAll('"', '""') + '"'
  }
  const fields = [
    'name',
    'slug',
    'target',
    'grade',
    'state',
    'rate',
    'latency',
    'slowest',
    'total',
    'delivered',
    'failed',
    'duplicates',
    'queued',
    'recovered',
    'lastSuccess',
  ]
  const csv = [fields.join(','), ...rows.map((r) => fields.map((k) => safe(r[k])).join(','))].join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  link.download = 'HookProof-' + mode + '-' + range + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
export function Health({ mode, range, revision, browse, edit, endpoints }) {
  const { data, error } = useData('/health?mode=' + mode + '&range=' + range, revision)
  if (!data) return <Pending error={error} />
  const items = data.items
  const completed = items.reduce((sum, r) => sum + r.delivered + r.failed, 0)
  const successes = items.reduce((sum, r) => sum + r.delivered, 0)
  const open = items.filter((r) => r.state !== 'closed').length
  return (
    <>
      <section className="panel summary-strip row spread">
        <div>
          <p>
            {mode === 'live' ? 'Live' : 'Demo'} · {ranges[range]}
          </p>
          <h2>
            {completed
              ? ((100 * successes) / completed).toFixed(1) + '% delivered'
              : 'No completed deliveries'}{' '}
            <span> · {open} circuits on watch</span>
          </h2>
        </div>
        <div className="row">
          <button onClick={() => exportRows(items, mode, range)}>
            <Download size={16} />
            CSV
          </button>
          <button onClick={() => window.print()}>
            <Printer size={16} />
            Print / PDF
          </button>
        </div>
      </section>
      <div className="endpoints health-grid">
        {items.map((r) => (
          <article className="panel health-card" key={r._id}>
            <header className="row spread">
              <div className="row">
                <Brand source={r.name} />
                <h2>{r.name}</h2>
              </div>
              <span
                className={
                  'badge ' +
                  ({ Healthy: 'delivered', Critical: 'failed', Degraded: 'duplicate', Probing: 'queued' }[
                    r.grade
                  ] || 'stale')
                }
              >
                <i />
                {r.grade}
              </span>
            </header>
            <div className="health-body">
              <p className="subtle">
                /hooks/{r.slug} · {r.target}
                {r.enabled ? '' : ' · Intake paused'}
              </p>
              <div className="row spread health-rate">
                <strong>{r.rate === null ? '—' : r.rate.toFixed(1) + '%'}</strong>
                <p>
                  {r.delivered} delivered · {r.failed} failed
                </p>
              </div>
              <div className={'meter ' + (r.rate === null ? 'empty-meter' : '')}>
                <i style={{ width: (r.rate ?? 0) + '%' }} />
              </div>
              <div className="counters">
                {[
                  ['Avg. time', r.latency == null ? '—' : Math.round(r.latency) + ' ms'],
                  ['Slowest', r.slowest == null ? '—' : r.slowest + ' ms'],
                  ['Queued', r.queued],
                  ['Retry wins', r.recovered],
                ].map(([k, v]) => (
                  <div key={k}>
                    <small>{k}</small>
                    <b>{v}</b>
                  </div>
                ))}
              </div>
              <div className={'notice ' + (r.state === 'open' ? 'danger-text' : '')}>
                <b>Circuit {r.state}</b> · {r.streak} consecutive failures
                {r.state === 'open' ? (
                  <p>Holding deliveries until {time(r.until)}.</p>
                ) : r.state === 'half-open' ? (
                  <p>The next delivery tests recovery.</p>
                ) : (
                  <p>
                    Opens at {r.threshold} failed runs. Last success{' '}
                    {r.lastSuccess ? relative(r.lastSuccess) : 'unavailable'}.
                  </p>
                )}
              </div>
              <footer className="row spread">
                <button className="quiet link" onClick={() => browse(r._id)}>
                  View events <ArrowRight size={15} />
                </button>
                <button className="quiet" onClick={() => edit(endpoints.find((ep) => ep._id === r._id))}>
                  Edit policy
                </button>
              </footer>
            </div>
          </article>
        ))}
      </div>
      {!items.length && <Blank title="No endpoints" text="Create an endpoint to start monitoring." />}
      <p className="subtle">
        Success uses delivered and failed originals in the selected period. Response times use the latest
        recorded duration per receipt. Circuit state reflects ongoing traffic, independent of the date filter.
      </p>
    </>
  )
}

export function Alerts({ alerts, mode, inspect, refresh }) {
  const { data, error } = alerts
  const [message, warn] = useState('')
  if (!data) return <Pending error={error} />
  return (
    <section className="panel alerts">
      <header className="row spread">
        <h2>{data.unread} unread</h2>
        <button
          disabled={!data.unread}
          onClick={async () => {
            try {
              await api('/alerts/read?mode=' + mode, 'POST')
              refresh()
            } catch (e) {
              warn(e.message)
            }
          }}
        >
          <CheckCheck size={16} />
          Mark all read
        </button>
      </header>
      <div className="notice row">
        <Bell size={16} />
        {mode === 'demo'
          ? 'Demo alerts stay in this workspace.'
          : data.mail
            ? 'Email enabled for circuit openings and recoveries.'
            : 'In-app alerts are active. Set SMTP_HOST and ALERT_TO in .env to enable email.'}
      </div>
      {message && <p className="error">{message}</p>}
      {!data.items.length ? (
        <Blank title="No alerts yet" text="Failures, paused delivery and recovery will appear here." />
      ) : (
        data.items.map((a) => (
          <article key={a._id} className={'row alert-item ' + (a.read ? '' : 'unread')}>
            {a.kind === 'recovery' ? (
              <CheckCircle2 className="ok" size={19} />
            ) : (
              <AlertTriangle className="bad-code" size={19} />
            )}
            <div>
              <strong>
                {a.title} · /hooks/{a.slug}
              </strong>
              <p>{a.message}</p>
              <small>
                {time(a.created)}
                {a.email !== 'off' ? ' · Email ' + a.email : ''}
              </small>
            </div>
            <button className="quiet link" onClick={() => inspect(a.receipt)}>
              Inspect
              <ArrowRight size={15} />
            </button>
          </article>
        ))
      )}
      <p className="note subtle">Latest 100 alerts · 30-day history</p>
    </section>
  )
}

export function Diagnosis({ event }) {
  const d = diagnose(event)
  if (!d) return null
  return (
    <div className="notice diagnosis">
      <strong>
        {d.title} · {d.level} priority
      </strong>
      <p>
        {event.scenario === 'failure'
          ? 'The sandbox returned HTTP 503. Replay this event to simulate recovery.'
          : d.action}
      </p>
      <small>Suggested check based on the last attempt</small>
    </div>
  )
}

function Diff({ a, b }) {
  const [hide, setHide] = useState(false)
  const { rows, truncated } = useMemo(
    () => differences(JSON.parse(a.body), JSON.parse(b.body)),
    [a.body, b.body]
  )
  const structural = rows.filter((r) => r.change !== 'Modified')
  const visible = hide ? structural : rows
  return (
    <div className="diff">
      <div className="compare-head">
        {[a, b].map((e, i) => (
          <div key={i}>
            <small>
              {i ? 'After' : 'Before'} · {time(e.received)}
            </small>
            <strong>{e.type}</strong>
            <code>{e.eventId}</code>
          </div>
        ))}
      </div>
      <div className="row spread wrap">
        <b>
          {rows.length} changes · {structural.length} structural
        </b>
        <label className="check">
          <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />
          Schema only
        </label>
      </div>
      {truncated && <p>Preview limited to 500 changes and 64 nesting levels.</p>}
      {!visible.length && !truncated && (
        <p>{hide ? 'No schema changes.' : 'The JSON values are identical.'}</p>
      )}
      {visible.map((r) => (
        <article key={r.path}>
          <div className="row spread">
            <code>{r.path}</code>
            <span
              className={
                'badge ' +
                ({ Removed: 'failed', Added: 'delivered', 'Type changed': 'duplicate' }[r.change] || 'queued')
              }
            >
              {r.change}
            </span>
          </div>
          <small>{r.types}</small>
          <div className="values">
            <code>{r.before}</code>
            <code>{r.after}</code>
          </div>
        </article>
      ))}
    </div>
  )
}
export function Reference({ event }) {
  const { data, error } = useData('/events/' + event._id + '/reference')
  if (!data) return <Pending error={error} />
  return data.previous ? (
    <>
      <p>Compared with the previous successful event of this type on the same endpoint.</p>
      <Diff a={data.previous} b={event} />
    </>
  ) : (
    <p>
      No earlier success for this endpoint and event type. Select two records in Event log for a manual
      comparison.
    </p>
  )
}
export function Compare({ ids, close }) {
  const a = useData('/events/' + ids[0]),
    b = useData('/events/' + ids[1])
  return (
    <Modal title="Compare payloads" wide close={close}>
      <div className="modal-body">
        {a.data && b.data ? <Diff a={a.data} b={b.data} /> : <Pending error={a.error || b.error} />}
      </div>
    </Modal>
  )
}
export function Selection({ items, selected, setSelected, failed, mode, refresh }) {
  const [dialog, show] = useState(null)
  const [busy, working] = useState(false)
  const [message, note] = useState('')
  async function confirm() {
    working(true)
    try {
      const result = await api('/bulk-replay', 'POST', { ids: selected, mode })
      note(
        result.accepted.length +
          ' queued · ' +
          result.skipped.length +
          ' skipped. Follow progress in Event log.'
      )
      setSelected([])
      refresh()
    } catch (e) {
      note(e.message)
    } finally {
      working(false)
      show(null)
    }
  }
  return (
    <div className="selection">
      <div className="row wrap">
        <button
          className="quiet link"
          disabled={!items.length}
          onClick={() => setSelected(selected.length ? [] : items.map((x) => x._id))}
        >
          {selected.length ? 'Clear selection' : 'Select page'}
        </button>
        <span className="subtle">{selected.length} selected</span>
        <button disabled={selected.length !== 2} onClick={() => show('diff')}>
          <GitCompareArrows size={15} />
          Compare two
        </button>
        {failed && (
          <button disabled={!selected.length} onClick={() => show('replay')}>
            <RotateCcw size={15} />
            Replay selected
          </button>
        )}
      </div>
      {message && <p role="status">{message}</p>}
      {dialog === 'diff' && <Compare ids={selected} close={() => show(null)} />}
      {dialog === 'replay' && (
        <Modal title="Replay selected failures?" close={() => show(null)}>
          <div className="modal-body">
            Queue {selected.length} failed events in {mode} mode?{' '}
            {mode === 'live' ? 'This may repeat external actions. ' : ''}HookProof skips quarantined, archived
            or already recovered events.
          </div>
          <footer className="modal-foot row end">
            <button onClick={() => show(null)}>Cancel</button>
            <button className="primary" disabled={busy} onClick={confirm}>
              Confirm batch
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}
