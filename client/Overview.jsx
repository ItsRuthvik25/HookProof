import { Trend, Signals } from './Flow'
import { Welcome } from './Operations'
import { useState } from 'react'
import { Activity, CircleCheck, CircleX, Copy, ArrowUpRight, ArrowRight } from 'lucide-react'
import { format, useData, Pending } from './common'
import { EventTable } from './Events'

const metrics = [
  ['total', 'Total events', Activity, '#7053ee'],
  ['delivered', 'Delivered', CircleCheck, '#11af80'],
  ['failed', 'Failed', CircleX, '#f25568'],
  ['duplicate', 'Duplicates', Copy, '#f19a21'],
]
const series = [
  ['delivered', 'Delivered', '#7055ec'],
  ['failed', 'Failed', '#f05c70'],
  ['duplicate', 'Duplicates', '#f4a839'],
]

// Piecewise cubic interpolation keeps each segment inside its observed range.
function line(values, width, height, max) {
  const step = width / (values.length - 1)
  const ys = values.map((v) => height - (v * height) / max)
  const slope = (i) => {
    if (!i || i === ys.length - 1) return 0
    const a = ys[i] - ys[i - 1],
      b = ys[i + 1] - ys[i]
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  }
  return (
    'M0 ' +
    ys[0] +
    ys
      .slice(1)
      .map(
        (y, i) =>
          ' C' +
          [
            (i + 0.34) * step,
            ys[i] + slope(i) / 3,
            (i + 0.66) * step,
            y - slope(i + 1) / 3,
            (i + 1) * step,
            y,
          ].join(' ')
      )
      .join('')
  )
}
function Area({ values, color, id, max, mini }) {
  const h = mini ? 36 : 156,
    w = mini ? 106 : 960
  const path = line(values, w, h, max)
  return (
    <svg
      viewBox={'0 -3 ' + w + ' ' + (h + 6)}
      preserveAspectRatio="none"
      className={mini ? 'mini' : 'series'}
      aria-hidden
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={color} stopOpacity={mini ? 0.19 : 0.22} />
          <stop offset="1" stopColor={color} stopOpacity=".012" />
        </linearGradient>
      </defs>
      {(mini || id === 'main-delivered') && (
        <path d={path + ' L' + w + ' ' + h + ' L0 ' + h + ' Z'} fill={'url(#' + id + ')'} />
      )}
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={mini ? 1.75 : id === 'main-delivered' ? 2.65 : 1.75}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
function Chart({ buckets, range }) {
  const [index, setIndex] = useState(null)
  const [hidden, toggle] = useState([])
  const visible = series.filter(([key]) => !hidden.includes(key))
  const peak = Math.max(1, ...buckets.flatMap((b) => visible.map(([key]) => b[key])))
  const step =
    [1, 2, 5, 10, 15, 20, 25, 40, 50, 75, 100, 150, 200, 250, 500, 1000].find((n) => n * 4 >= peak) ||
    Math.ceil(peak / 400) * 100
  const max = step * 4
  const date = (i) =>
    new Date(buckets[i].time).toLocaleString(
      'en-GB',
      range === '7d'
        ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
        : { hour: '2-digit', minute: '2-digit' }
    )
  return (
    <section className="panel chart">
      <header className="spread row">
        <h2>Event activity</h2>
        <div className="row legend">
          {series.map(([key, label, color]) => (
            <button
              className={'quiet ' + (hidden.includes(key) ? 'muted' : '')}
              key={key}
              aria-pressed={!hidden.includes(key)}
              onClick={() =>
                toggle(
                  hidden.includes(key)
                    ? hidden.filter((k) => k !== key)
                    : visible.length > 1
                      ? [...hidden, key]
                      : []
                )
              }
            >
              <i style={{ background: color }} />
              {label}
            </button>
          ))}
        </div>
      </header>
      <div
        className="plot"
        role="group"
        aria-label="Event activity by time. Use left and right arrows for values."
        tabIndex={0}
        onPointerLeave={() => setIndex(null)}
        onBlur={() => setIndex(null)}
        onKeyDown={(e) => {
          if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault()
            setIndex(Math.max(0, Math.min(23, (index ?? 0) + (e.key === 'ArrowRight' ? 1 : -1))))
          }
        }}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          setIndex(Math.max(0, Math.min(23, Math.round(((e.clientX - box.left) * 23) / box.width))))
        }}
      >
        {[4, 3, 2, 1, 0].map((tick) => (
          <div className="gridline" key={tick} style={{ top: 100 - 25 * tick + '%' }}>
            <span>{format(tick * step)}</span>
          </div>
        ))}
        {visible.map(([key, , color]) => (
          <Area key={key} id={'main-' + key} color={color} max={max} values={buckets.map((b) => b[key])} />
        ))}
        <div className="ticks">
          {[0, 4, 8, 12, 16, 20, 23].map((i) => (
            <span key={i}>{date(i)}</span>
          ))}
        </div>
        {index !== null && (
          <div className="cursor" style={{ left: (index * 100) / 23 + '%' }}>
            {visible.map(([key, , color]) => (
              <i
                key={key}
                style={{ background: color, top: 100 - (buckets[index][key] * 100) / max + '%' }}
              />
            ))}
            <aside className={'tooltip ' + (index >= 12 ? 'reverse' : '')} aria-live="polite">
              <b>{date(index)}</b>
              {visible.map(([key, label, color]) => (
                <div key={key} className="row">
                  <i style={{ background: color }} />
                  {label}
                  <strong>{buckets[index][key]}</strong>
                </div>
              ))}
            </aside>
          </div>
        )}
      </div>
    </section>
  )
}
export function Overview({
  go,
  anomalyCount,
  mode,
  connect,
  demo,
  guide,
  summary,
  range,
  revision,
  browse,
  inspect,
  replay,
}) {
  const list = useData('/events?mode=' + mode + '&size=6&range=' + range, revision)
  if (!summary.data) return <Pending error={summary.error} />
  const { buckets } = summary.data
  return (
    <>
      <div className="metrics">
        {metrics.map(([key, label, Icon, color]) => {
          const values = buckets.map((b) => b[key])
          const points = values.filter((_, i) => i % 2 === 1).map((n, i) => n + values[i * 2])
          return (
            <button
              key={key}
              className="metric panel"
              style={{ '--tone': color }}
              onClick={() => browse(key === 'total' ? 'all' : key)}
            >
              <div className="row">
                <span className="square">
                  <Icon size={17} strokeWidth={2.15} />
                </span>
                {label}
                <ArrowUpRight className="jump" size={15} />
              </div>
              <div className="row spread">
                <strong>{format(values.reduce((a, b) => a + b, 0))}</strong>
                <Area mini id={'spark-' + key} color={color} values={points} max={Math.max(1, ...points)} />
              </div>
              <Trend current={values.reduce((a, b) => a + b, 0)} before={summary.data.previous[key]} />
            </button>
          )
        })}
      </div>
      <Signals summary={summary.data} go={go} browse={browse} anomalyCount={anomalyCount} />
      {mode === 'live' && !buckets.some((b) => b.total) ? (
        <Welcome connect={connect} demo={demo} guide={guide} />
      ) : (
        <Chart buckets={buckets} range={range} />
      )}
      <section className="panel table-panel">
        <header className="spread row">
          <h2>Recent events</h2>
          <button className="quiet link" onClick={() => browse('all')}>
            View all events <ArrowRight size={15} />
          </button>
        </header>
        <EventTable list={list} inspect={inspect} replay={replay} />
      </section>
    </>
  )
}
