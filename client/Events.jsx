import { Diagnosis, Reference, Selection } from './Operations'
import { useEffect, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Search,
  RotateCcw,
  ListFilter,
  ArrowUpRight,
  Timer,
  CircleCheck,
  CircleX,
} from 'lucide-react'
import {
  Brand,
  Blank,
  Status,
  Select,
  Pending,
  Modal,
  CopyButton,
  Snippet,
  labels,
  relative,
  time,
  useData,
  format,
  pretty,
} from './common'

import { Timeline } from './Flow'
export const canReplay = (e) =>
  !['Quarantined', 'Archived'].includes(e.dead?.state) && ['failed', 'delivered'].includes(e.status)
export function EventTable({ list, inspect, replay, selected, toggle }) {
  if (!list.data) return <Pending error={list.error} />
  if (!list.data.items.length)
    return (
      <Blank title="No matching events" text="Change the time range or check the selected traffic mode." />
    )
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Event</th>
            <th>Status</th>
            <th>Endpoint</th>
            <th>Response</th>
            <th>Duration</th>
            <th>Received</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {list.data.items.map((e) => (
            <tr key={e._id} onClick={() => inspect(e._id)}>
              <td>
                {selected && (
                  <input
                    className="pick"
                    type="checkbox"
                    checked={selected.includes(e._id)}
                    aria-label={'Select ' + e.eventId}
                    onClick={(ev) => ev.stopPropagation()}
                    onChange={() => toggle(e._id)}
                  />
                )}
                <button className="quiet event-name" title={e.type + ' · ' + e.source}>
                  <Brand source={e.source} />
                  <span>{e.type}</span>
                </button>
              </td>
              <td>
                <Status status={e.status} />
              </td>
              <td className="mono">/hooks/{e.slug}</td>
              <td className={'mono ' + (e.code >= 400 ? 'bad-code' : '')}>{e.code || '—'}</td>
              <td>{e.duration === null ? '—' : e.duration + ' ms'}</td>
              <td title={time(e.received)}>{relative(e.received)}</td>
              <td>
                <div className="row end">
                  {canReplay(e) && (
                    <button
                      className="icon quiet"
                      title="Replay event"
                      aria-label={'Replay ' + e.type}
                      onClick={(ev) => {
                        ev.stopPropagation()
                        replay(e)
                      }}
                    >
                      <RotateCcw size={15} />
                    </button>
                  )}
                  <ChevronRight size={16} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Events({ mode, refresh, endpoints, revision, inspect, replay, filters, update, failed }) {
  const [selected, setSelected] = useState([])
  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  useEffect(() => setSelected([]), [filters])
  const [query, setQuery] = useState(filters.q)
  const change = (patch) => update((prev) => ({ ...prev, page: 1, ...patch }))
  useEffect(() => {
    if (query === filters.q) return
    const handle = setTimeout(() => change({ q: query }), 250)
    return () => clearTimeout(handle)
  }, [query, filters.q])
  const list = useData(
    '/events?' + new URLSearchParams({ mode, ...filters, ...(failed && { status: 'failed' }) }),
    revision
  )
  const data = list.data
  const options = Object.fromEntries(endpoints.map((ep) => [ep._id, ep.name]))
  return (
    <section className="panel table-panel">
      <div className="filters row">
        <label className="search row">
          <Search size={17} />
          <input
            aria-label="Search events"
            type="search"
            maxLength={120}
            placeholder="Search event, source or ID"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {!failed && (
          <Select
            icon={ListFilter}
            label="Filter status"
            value={filters.status}
            options={{ all: 'All statuses', ...labels }}
            onChange={(status) => change({ status })}
          />
        )}
        <Select
          label="Filter endpoint"
          value={filters.endpointId}
          options={{ all: 'All endpoints', ...options }}
          onChange={(endpointId) => change({ endpointId })}
        />
      </div>
      <Selection
        items={data?.items || []}
        selected={selected}
        setSelected={setSelected}
        failed={failed}
        mode={mode}
        refresh={refresh}
      />
      <EventTable list={list} inspect={inspect} replay={replay} selected={selected} toggle={toggle} />
      {data && (
        <footer className="row spread pagination">
          <span>
            {data.total
              ? format((data.page - 1) * data.size + 1) +
                '–' +
                format(Math.min(data.page * data.size, data.total)) +
                ' of '
              : ''}
            {format(data.total)} events
          </span>
          <div className="row">
            <button
              aria-label="Previous page"
              className="icon"
              disabled={data.page === 1}
              onClick={() => change({ page: data.page - 1 })}
            >
              <ChevronLeft size={16} />
            </button>
            <span>Page {data.page}</span>
            <button
              aria-label="Next page"
              className="icon"
              disabled={data.page * data.size >= data.total}
              onClick={() => change({ page: data.page + 1 })}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </footer>
      )}
    </section>
  )
}

export function Inspector({ id, revision, inspect, replay, close, receipts, retest }) {
  const { data: e, error } = useData('/events/' + id, revision)
  const [tab, setTab] = useState('Payload')
  const last = e?.attempts.at(-1)
  const sandbox = e?.target === 'Sandbox'
  return (
    <Modal title="Event details" close={close} drawer>
      {!e ? (
        <Pending error={error} />
      ) : (
        <>
          <div className="modal-body details">
            <div className="row event-title">
              <Brand source={e.source} />
              <h2>{e.type}</h2>
            </div>
            <div className="row">
              <Status status={e.status} />
              <span className="subtle">
                {e.source} · {time(e.received)}
              </span>
            </div>
            {e.duplicateCount > 0 && (
              <div className="notice">
                {format(e.duplicateCount)} duplicate{' '}
                {e.duplicateCount === 1 ? 'receipt was' : 'receipts were'} blocked. Only the original can be
                delivered.
                <button className="quiet link" onClick={() => receipts(e.eventId)}>
                  View all receipts <ArrowUpRight size={15} />
                </button>
              </div>
            )}
            {e.status === 'duplicate' && (
              <div className="notice">
                This ID was already received on this endpoint. No second delivery was made.
                <button className="quiet link" onClick={() => inspect(e.originalId)}>
                  Inspect original <ArrowUpRight size={15} />
                </button>
              </div>
            )}
            {e.status === 'stale' && (
              <div className="notice">
                A newer or equal sequence was already received for this stream. This delivery was skipped.
              </div>
            )}
            {e.status === 'queued' && (
              <div className="notice">
                {e.heldUntil ? 'Circuit paused delivery until ' + time(e.heldUntil) : 'Waiting for delivery'}.
                This view updates automatically.
              </div>
            )}
            {e.dead && (
              <div className="notice">
                Dead letter · {e.dead.state}
                {e.dead.state === 'Scheduled' && e.due ? ' for ' + time(e.due) : ''}
                {e.dead.note && <p>{e.dead.note}</p>}
              </div>
            )}
            <Diagnosis event={e} />
            <dl>
              <dt>Event ID</dt>
              <dd className="row mono">
                {e.eventId}
                <CopyButton label="Copy event ID" value={e.eventId} />
              </dd>
              <dt>Traffic</dt>
              <dd>{e.mode === 'live' ? 'Live request' : 'Demo'}</dd>
              {e.github && (
                <>
                  <dt>Signature</dt>
                  <dd className="ok">GitHub HMAC verified</dd>
                  <dt>Repository</dt>
                  <dd>{e.github.repository || '—'}</dd>
                  <dt>Sender</dt>
                  <dd>{e.github.actor || '—'}</dd>
                  <dt>Activity</dt>
                  <dd>{e.github.action || e.github.ref || e.type}</dd>
                </>
              )}
              <dt>Endpoint</dt>
              <dd className="mono">/hooks/{e.slug}</dd>
              <dt>Destination</dt>
              <dd>
                {e.target}
                {e.scenario === 'sample' ? ' · Sample data' : e.scenario ? ' · Test event' : ''}
              </dd>
              <dt>Response</dt>
              <dd>
                {e.code ? 'HTTP ' + e.code : '—'}
                {e.duration !== null && ' · ' + e.duration + ' ms'}
              </dd>
              <dt>Replays</dt>
              <dd>{e.replays}</dd>
              {e.stream && (
                <>
                  <dt>Stream</dt>
                  <dd>{e.stream}</dd>
                  <dt>Sequence</dt>
                  <dd>{e.sequence}</dd>
                </>
              )}
            </dl>
            <nav className="tabs row">
              {['Payload', 'Headers', 'Response', 'Attempts', 'Timeline', 'Compare'].map((name) => (
                <button
                  key={name}
                  className={'quiet ' + (tab === name ? 'chosen' : '')}
                  onClick={() => setTab(name)}
                >
                  {name}
                </button>
              ))}
            </nav>
            {tab === 'Timeline' && <Timeline event={e} />}
            {tab === 'Compare' && <Reference event={e} />}
            {tab === 'Payload' && (
              <>
                <p>Known sensitive fields are masked here. Replay uses the stored original.</p>
                <Snippet text={pretty(e.body)} />
                <button className="retest" onClick={() => retest(e)}>
                  Edit a copy in simulator
                </button>
              </>
            )}
            {tab === 'Headers' && (
              <>
                <p>Delivery headers · secrets excluded</p>
                <Snippet
                  text={JSON.stringify(
                    {
                      ...e.testHeaders,
                      'Content-Type': 'application/json',
                      'X-Event-Id': e.eventId,
                      'X-Event-Type': e.type,
                      'Idempotency-Key': e.endpointId + ':' + e.eventId,
                      ...(e.stream && { 'X-Stream-Id': e.stream, 'X-Sequence': String(e.sequence) }),
                    },
                    null,
                    2
                  )}
                />
              </>
            )}
            {tab === 'Response' &&
              (last ? (
                <>
                  <p>
                    Latest attempt · {last.code || 'Connection error'} · {last.duration} ms
                  </p>
                  <Snippet text={pretty(last.body) || '(empty body)'} />
                </>
              ) : (
                <p>No response recorded.</p>
              ))}
            {tab === 'Attempts' &&
              (!last ? (
                <p>No delivery attempts.</p>
              ) : (
                e.attempts
                  .slice()
                  .reverse()
                  .map((a, i) => (
                    <div className="attempt row" key={i}>
                      {a.code >= 200 && a.code < 300 ? (
                        <CircleCheck className="ok" size={19} />
                      ) : (
                        <CircleX className="bad-code" size={19} />
                      )}
                      <div>
                        <strong>
                          {a.run ? 'Replay ' + a.run : 'Original'} · Attempt {a.number}
                        </strong>
                        <p>{time(a.at)}</p>
                      </div>
                      <span>
                        {a.code || 'Error'} · {a.duration} ms
                      </span>
                    </div>
                  ))
              ))}
          </div>
          {canReplay(e) && (
            <footer className="modal-foot row spread">
              <span className="row subtle">
                <Timer size={16} />
                {sandbox ? 'Sandbox delivery' : 'External delivery'}
              </span>
              <button className="primary" onClick={() => replay(e)}>
                <RotateCcw size={16} />
                Replay event
              </button>
            </footer>
          )}
        </>
      )}
    </Modal>
  )
}
