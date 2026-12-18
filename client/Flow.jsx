import { useState } from 'react'
import {
  ArrowRight,
  Check,
  Copy,
  Inbox,
  ListChecks,
  Pause,
  Play,
  Send,
  ShieldCheck,
  X,
  Clock,
  GitBranch,
  Activity,
} from 'lucide-react'
import { Blank, Pending, useData, Status, relative, format } from './common'

const stepText = {
  receive: 'Received',
  validate: 'Validated',
  dedupe: 'Unique',
  duplicate: 'Duplicate',
  queue: 'Queued',
  send: 'Sending',
  hold: 'On hold',
  error: 'Error',
  delivered: 'Delivered',
  retry: 'Retrying',
  failed: 'Failed',
  stale: 'Stale',
  replay: 'Replay',
}
function stamp(at) {
  return new Date(at).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
  })
}
export function Timeline({ event }) {
  if (!event.trace?.length)
    return (
      <p className="notice">
        This older record has no stage timestamps. Its delivery history is under Attempts.
      </p>
    )
  return (
    <ol className="trace-list">
      {event.trace.map((step, i) => (
        <li key={i} data-step={step.kind}>
          <time>{stamp(step.at)}</time>
          <i />
          <span>{step.label}</span>
          <small>+{format(Math.max(0, +new Date(step.at) - new Date(event.received)))} ms</small>
        </li>
      ))}
    </ol>
  )
}
function Path({ event, run }) {
  const steps = event.trace
  const last = steps.at(-1)
  const blocked = ['duplicate', 'stale'].includes(last.kind)
  const nodes = [
    ['Receive', Inbox, steps.find((s) => s.kind === 'receive')],
    ['Validate', ShieldCheck, steps.find((s) => s.kind === 'validate')],
    ['Check ID', Copy, steps.find((s) => ['dedupe', 'duplicate'].includes(s.kind))],
    [
      'Queue',
      ListChecks,
      steps.findLast((s) => ['queue', 'hold', 'retry', 'replay', 'stale'].includes(s.kind)),
    ],
    ['Deliver', Send, !blocked && ['send', 'delivered', 'failed'].includes(last.kind) ? last : null],
  ]
  return (
    <div key={event._id + ':' + run} className="path-grid">
      {nodes.map(([label, Icon, s], i) => {
        const state = !s
          ? 'idle'
          : s.kind === 'failed'
            ? 'bad'
            : ['hold', 'retry', 'duplicate', 'stale'].includes(s.kind)
              ? 'warn'
              : s.kind === 'send'
                ? 'busy'
                : 'good'
        return (
          <div key={label} className={'node ' + state} style={{ '--delay': i * 165 + 'ms' }}>
            <div>
              <Icon />
              <span>{state === 'bad' ? <X /> : state === 'good' ? <Check /> : <Clock />}</span>
            </div>
            <b>{label}</b>
            <small>
              {s
                ? stepText[s.kind]
                : blocked
                  ? 'Skipped'
                  : event.status === 'queued' && i === 4
                    ? 'Pending'
                    : 'No trace'}
            </small>
          </div>
        )
      })}
    </div>
  )
}
export function Flow({ mode, revision, inspect, play, initial }) {
  const [selected, choose] = useState(initial || null)
  const { data, error } = useData(
    '/flow?mode=' + mode + (selected ? '&pin=' + encodeURIComponent(selected) : ''),
    revision
  )
  const [run, animate] = useState(0)
  if (!data) return <Pending error={error} />
  const event = data.items.find((e) => e._id === selected) || data.items[0]
  if (!event)
    return (
      <section className="panel">
        <Blank
          title="Waiting for a traced request"
          text="This view follows new deliveries. Earlier samples have no stage timestamps."
        >
          <button className="primary" onClick={play}>
            Try the playground <ArrowRight size={15} />
          </button>
        </Blank>
      </section>
    )
  return (
    <>
      <section className="panel route-panel">
        <header className="row spread wrap">
          <div className="row">
            <GitBranch size={19} />
            <h2>{event.type}</h2>
            <Status status={event.status} />
          </div>
          <div className="row">
            <button className="quiet link" onClick={() => choose(selected ? null : event._id)}>
              {selected ? (
                <>
                  <Play size={14} />
                  Follow latest
                </>
              ) : (
                <>
                  <Pause size={14} />
                  Pin event
                </>
              )}
            </button>
            <button onClick={() => animate(run + 1)}>
              <Play size={14} />
              Animate trace
            </button>
          </div>
        </header>
        <Path event={event} run={run} />
        <footer className="spread row wrap">
          <span className="mono">
            /hooks/{event.slug} → {event.target}
          </span>
          <span>
            {event.code ? 'HTTP ' + event.code + ' · ' : ''}
            {event.duration == null ? 'No response yet' : event.duration + ' ms'}
          </span>
          <button className="quiet link" onClick={() => inspect(event._id)}>
            Inspect event <ArrowRight size={14} />
          </button>
        </footer>
      </section>
      <div className="split-grid">
        <section className="panel">
          <header className="row spread">
            <h2>Recent traces</h2>
            <small>{selected ? 'Pinned' : 'Following latest'}</small>
          </header>
          <div className="scroll-section">
            {data.items.map((row) => (
              <button
                key={row._id}
                className={'pick-row ' + (row._id === event._id ? 'selected' : '')}
                onClick={() => choose(row._id)}
              >
                <span>
                  <b>{row.type}</b>
                  <small>
                    /{row.slug} · {relative(row.updated)}
                  </small>
                </span>
                <Status status={row.status} />
              </button>
            ))}
          </div>
        </section>
        <section className="panel">
          <header className="row spread">
            <h2>Delivery timeline</h2>
            <Activity size={17} />
          </header>
          <div className="scroll-section padded">
            <Timeline event={event} />
          </div>
        </section>
      </div>
    </>
  )
}
export function Trend({ current, before }) {
  if (!before) return <span className="trend">{current ? 'New activity' : 'No change'}</span>
  const diff = Math.round(((current - before) * 100) / before)
  return (
    <span className="trend">
      {diff > 0 ? '+' : ''}
      {diff}% vs prior period
    </span>
  )
}
export function Signals({ summary, browse, go, anomalyCount }) {
  const { buckets, latency, activeIncidents } = summary
  const total = (key) => buckets.reduce((sum, b) => sum + b[key], 0)
  const delivered = total('delivered'),
    completed = delivered + total('failed')
  return (
    <div className="panel signals">
      {[
        [
          'Delivery success',
          completed ? ((100 * delivered) / completed).toFixed(1) + '%' : '—',
          () => go('health'),
        ],
        ['Avg. response', latency == null ? '—' : Math.round(latency) + ' ms', () => go('health')],
        ['Queued', total('queued'), () => browse('queued')],
        ['Out of order', total('stale'), () => browse('stale')],
        ['Open incidents', activeIncidents, () => go('incidents')],
        ['Anomalies', anomalyCount ?? '…', () => go('anomalies')],
      ].map(([name, value, action]) => (
        <button key={name} className="quiet" onClick={action}>
          <small>{name}</small>
          <b>{value}</b>
        </button>
      ))}
    </div>
  )
}
