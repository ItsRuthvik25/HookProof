import { useEffect, useState, useRef } from 'react'
import {
  Check,
  Copy,
  ChevronDown,
  X,
  Github,
  Webhook,
  ShoppingBag,
  TriangleAlert,
  LoaderCircle,
} from 'lucide-react'

export const labels = {
  delivered: 'Delivered',
  failed: 'Failed',
  duplicate: 'Duplicate',
  stale: 'Out of order',
  queued: 'Queued',
}
export const ranges = { '1h': 'Last hour', '24h': 'Last 24 hours', '7d': 'Last 7 days' }
export const format = (n) => n?.toLocaleString('en-US')
export const pretty = (body) => {
  try {
    return JSON.stringify(JSON.parse(body), null, 2)
  } catch {
    return body
  }
}
export const time = (date) =>
  new Date(date).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
export function relative(date) {
  const sec = Math.max(0, (Date.now() - new Date(date)) / 1000)
  for (const [scale, unit] of [
    [86400, 'd'],
    [3600, 'h'],
    [60, 'm'],
    [1, 's'],
  ]) {
    if (sec >= scale) return Math.floor(sec / scale) + unit + ' ago'
  }
  return 'Just now'
}

export async function api(path, method = 'GET', data) {
  const result = await fetch('/api' + path, {
    method,
    ...(data && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  })
  if (result.status === 204) return
  const json = await result.json()
  if (!result.ok) {
    if (result.status === 401 && path !== '/login') window.dispatchEvent(new Event('expired'))
    throw new Error(json.error || 'Request failed.')
  }
  return json
}

export function useData(path, revision = 0) {
  const [state, set] = useState({})
  useEffect(() => {
    let current = true
    api(path)
      .then((data) => {
        if (current) set({ path, data })
      })
      .catch((error) => {
        if (current) set({ path, error: error.message })
      })
    return () => {
      current = false
    }
  }, [path, revision])
  return state.path === path ? state : {}
}

export function Pending({ error }) {
  return (
    <div className={'pending' + (error ? ' error' : '')}>
      {error ? (
        <>
          <TriangleAlert size={18} />
          {error}
        </>
      ) : (
        <>
          <LoaderCircle className="spin" size={18} />
          Loading…
        </>
      )}
    </div>
  )
}
export function Status({ status }) {
  return (
    <span className={'badge ' + status}>
      <i />
      {labels[status] || status}
    </span>
  )
}
export function Select({ label, value, options, onChange, icon: Icon }) {
  return (
    <label className="select">
      {Icon && <Icon size={16} />}
      <span>{options[value]}</span>
      <ChevronDown size={15} />
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(options).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  )
}
export function CopyButton({ value, label = 'Copy', show = false }) {
  const [status, set] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      set('Copied')
    } catch {
      set('Select to copy')
    }
    setTimeout(() => set(''), 1900)
  }
  return (
    <button
      type="button"
      className={'quiet ' + (show ? '' : 'icon')}
      title={label}
      aria-label={label}
      onClick={copy}
    >
      {status === 'Copied' ? <Check size={15} /> : <Copy size={15} />}
      {show && (status || label)}
      {!show && status && <span className="copy-tip">{status}</span>}
    </button>
  )
}

export function Modal({ title, children, close, drawer = false, wide = false }) {
  const dialog = useRef(null)
  useEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className={drawer ? 'drawer' : wide ? 'wide' : ''}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="modal-inner">
        <header className="row spread">
          <h2>{title}</h2>
          <button className="icon quiet" aria-label="Close" onClick={close}>
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function Brand({ source }) {
  const name = source.toLowerCase()
  const mark = {
    stripe: <b className="stripe">s</b>,
    github: <Github fill="currentColor" size={19} />,
    shopify: <ShoppingBag size={17} strokeWidth={2.6} />,
    slack: <b className="slack">✣</b>,
    linear: <b className="linear" />,
  }
  return (
    <span className={'brand ' + (Object.hasOwn(mark, name) ? name + '-icon' : 'generic')} aria-hidden>
      {Object.hasOwn(mark, name) ? mark[name] : <Webhook size={17} />}
    </span>
  )
}
export function Snippet({ text }) {
  return (
    <div className="snippet">
      <CopyButton value={text} />
      <pre>{text}</pre>
    </div>
  )
}
export function Blank({ title, text, children }) {
  return (
    <div className="empty">
      <Webhook size={26} />
      <h3>{title}</h3>
      <p>{text}</p>
      {children}
    </div>
  )
}
