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

export const canReplay = (e) => ['failed', 'delivered'].includes(e.status)
export function EventTable({ list, inspect, replay }) {
  if (!list.data) return <Pending error={list.error} />
  if (!list.data.items.length)
    return <Blank title="No matching events" text="Try another filter or send a test event." />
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

export function Events({ endpoints, revision, inspect, replay, filters, update, failed }) {
  const [query, setQuery] = useState(filters.q)
  const change = (patch) => update((prev) => ({ ...prev, page: 1, ...patch }))
  useEffect(() => {
    if (query === filters.q) return
    const handle = setTimeout(() => change({ q: query }), 250)
    return () => clearTimeout(handle)
  }, [query, filters.q])
  const list = useData(
    '/events?' + new URLSearchParams({ ...filters, ...(failed && { status: 'failed' }) }),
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
            maxLength={100}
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
      <EventTable list={list} inspect={inspect} replay={replay} />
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

export function Inspector({ id, revision, inspect, replay, close, receipts }) {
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
                Waiting for delivery{last ? ' after a failed attempt' : ''}. This view updates automatically.
              </div>
            )}
            {e.status === 'failed' && (
              <div className="notice danger-text">
                {e.scenario === 'failure'
                  ? 'The test receiver returned 503. Replay this event to simulate recovery.'
                  : 'Delivery failed. Inspect the response before replaying.'}
              </div>
            )}
            <dl>
              <dt>Event ID</dt>
              <dd className="row mono">
                {e.eventId}
                <CopyButton label="Copy event ID" value={e.eventId} />
              </dd>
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
              {['Payload', 'Headers', 'Response', 'Attempts'].map((name) => (
                <button
                  key={name}
                  className={'quiet ' + (tab === name ? 'chosen' : '')}
                  onClick={() => setTab(name)}
                >
                  {name}
                </button>
              ))}
            </nav>
            {tab === 'Payload' && <Snippet text={pretty(e.body)} />}
            {tab === 'Headers' && (
              <>
                <p>Delivery headers · secrets excluded</p>
                <Snippet
                  text={JSON.stringify(
                    {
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
