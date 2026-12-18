import { Health, Alerts } from './Operations'
import { Bell, HeartPulse, Radio } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { io } from 'socket.io-client'
import {
  LayoutDashboard,
  ListTree,
  Webhook,
  BookOpen,
  FlaskConical,
  ChevronRight,
  PanelLeft,
  Plus,
  CalendarDays,
  TriangleAlert,
  X,
  Menu,
  CircleCheck,
  LogOut,
  RefreshCw,
  ArrowRight,
  RotateCcw,
} from 'lucide-react'
import { api, useData, Modal, Pending, Select, ranges } from './common'
import { Overview } from './Overview'
import { Events, Inspector } from './Events'
import { Endpoints, EndpointForm, Guide, GitHubSetup } from './Endpoints'
import { Simulator } from './Simulator'
import { Flow } from './Flow'
import { Playground } from './Playground'
import { Audit, Incidents, Anomalies, DeadLetters } from './Response'
import {
  Sun,
  Moon,
  Monitor,
  GitBranch,
  Terminal,
  Siren,
  Archive,
  ChartNoAxesCombined,
  ClipboardList,
} from 'lucide-react'
import './style.css'
import './v3.css'

const pages = {
  flow: ['Live flow', GitBranch, 'Follow the latest request or pin a delivery to inspect each stage.'],
  playground: ['Playground', Terminal, 'Build and send test requests to the isolated Demo receiver.'],
  incidents: ['Incidents', Siren, 'Investigate related failures and document recovery.'],
  dead: ['Dead letters', Archive, 'Review, quarantine or replay events after delivery stops.'],
  anomalies: [
    'Anomalies',
    ChartNoAxesCombined,
    'Spot unusual traffic, failure rates, duplicates and latency.',
  ],
  audit: ['Audit log', ClipboardList, 'Review operator actions and automatic recovery across the workspace.'],
  overview: ['Overview', LayoutDashboard, 'Monitor webhook traffic and delivery health.'],
  events: ['Event log', ListTree, 'Search incoming events and inspect delivery attempts.'],
  failures: ['Failed events', TriangleAlert, 'Investigate failures and replay individual deliveries.'],
  health: ['Endpoint health', HeartPulse, 'Check reliability, circuit status and response times.'],
  alerts: ['Notifications', Bell, 'Follow delivery failures and recoveries.'],
  endpoints: ['Endpoints', Webhook, 'Manage webhook URLs, destinations and retry settings.'],
  guide: ['API guide', BookOpen, 'Connect a sender and verify how HookProof handles events.'],
}
const current = () => (Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : 'overview')
const defaults = { q: '', status: 'all', endpointId: 'all', range: 'all', page: 1 }
function BrandTitle() {
  return (
    <div className="brand-title row">
      <img src="/mark.svg" width="35" height="35" alt="" />
      HookProof
    </div>
  )
}
function useTheme() {
  const [preference, choose] = useState(() => localStorage.getItem('hp_theme') || 'system')
  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.dataset.theme =
        preference === 'system' ? (dark.matches ? 'dark' : 'light') : preference
    }
    localStorage.setItem('hp_theme', preference)
    apply()
    dark.addEventListener('change', apply)
    return () => dark.removeEventListener('change', apply)
  }, [preference])
  return [preference, choose]
}
function App() {
  const theme = useTheme()
  const [session, auth] = useState()
  const [error, warn] = useState('')
  useEffect(() => {
    const expire = () => auth({ signedIn: false, protected: true })
    api('/session')
      .then(auth)
      .catch((e) => warn(e.message))
    window.addEventListener('expired', expire)
    return () => window.removeEventListener('expired', expire)
  }, [])
  if (!session) return <Pending error={error} />
  async function login(e) {
    e.preventDefault()
    try {
      auth(await api('/login', 'POST', { password: new FormData(e.target).get('password') }))
      warn('')
    } catch (err) {
      warn(err.message)
    }
  }
  if (!session.signedIn)
    return (
      <main className="login">
        <form className="panel stack" onSubmit={login}>
          <BrandTitle />
          <h2>Sign in to your workspace</h2>
          <label>
            Password
            <input type="password" name="password" autoComplete="current-password" required />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="primary">
            Sign in <ArrowRight size={16} />
          </button>
        </form>
      </main>
    )
  return (
    <Dashboard
      theme={theme}
      logout={
        session.protected
          ? async () => {
              await api('/logout', 'POST')
              auth({ signedIn: false, protected: true })
            }
          : null
      }
    />
  )
}

function Dashboard({ logout, theme: [preference, choose] }) {
  const ThemeIcon = preference === 'system' ? Monitor : preference === 'light' ? Sun : Moon
  const [mode, setMode] = useState(() => (localStorage.getItem('hp_mode') === 'demo' ? 'demo' : 'live'))
  function switchMode(value) {
    setMode(value)
    localStorage.setItem('hp_mode', value)
    update(defaults)
    close()
  }
  const [page, show] = useState(current)
  const [range, select] = useState('24h')
  const [filters, update] = useState(defaults)
  const [mobile, menu] = useState(false)
  const [collapsed, collapse] = useState(false)
  const [revision, tick] = useState(0)
  const [live, connect] = useState(false)
  const [modal, open] = useState(null)
  const [message, toast] = useState('')
  const [busy, working] = useState(false)
  const refresh = () => tick((n) => n + 1)
  const close = () => open(null)
  const inspect = (id) => open({ kind: 'inspect', id })
  const replay = (event) => open({ kind: 'replay', event, previous: modal })
  useEffect(() => {
    const change = () => {
      show(current())
      menu(false)
      close()
      window.scrollTo(0, 0)
    }
    const escape = (e) => {
      if (e.key === 'Escape') menu(false)
    }
    window.addEventListener('hashchange', change)
    window.addEventListener('keydown', escape)
    const socket = io()
    let timeout
    socket.on('connect', () => {
      connect(true)
      refresh()
    })
    socket.on('disconnect', () => connect(false))
    socket.on('refresh', () => {
      if (!timeout)
        timeout = setTimeout(() => {
          timeout = null
          refresh()
        }, 160)
    })
    const timer = setInterval(refresh, 15000)
    return () => {
      socket.disconnect()
      clearTimeout(timeout)
      clearInterval(timer)
      window.removeEventListener('hashchange', change)
      window.removeEventListener('keydown', escape)
    }
  }, [])
  useEffect(() => {
    if (message) {
      const id = setTimeout(() => toast(''), 3200)
      return () => clearTimeout(id)
    }
  }, [message])
  useEffect(() => {
    document.title = pages[page][0] + ' · HookProof'
  }, [page])
  const summary = useData('/summary?mode=' + mode + '&range=' + range, revision)
  const signals = useData('/anomalies?mode=' + mode, revision)
  const anomalyCount = signals.data?.items.filter((s) => s.flagged).length
  const counts = {
    incidents: summary.data?.activeIncidents,
    dead: summary.data?.deadCount,
    anomalies: anomalyCount,
  }
  const alerts = useData('/alerts?mode=' + mode, revision)
  const config = useData('/endpoints', revision)
  const endpoints = config.data?.items || []
  function go(name, patch = {}) {
    update({ ...defaults, ...patch })
    menu(false)
    close()
    location.hash = name
    if (current() === page) window.scrollTo(0, 0)
  }
  function saved(text) {
    close()
    refresh()
    toast(text)
  }
  async function confirm() {
    working(true)
    try {
      if (modal.kind === 'delete') {
        await api('/endpoints/' + modal.ep._id, 'DELETE')
        saved('Endpoint deleted')
      } else {
        const { id } = await api('/events/' + modal.event._id + '/replay', 'POST')
        refresh()
        inspect(id)
        toast('Replay queued')
      }
    } catch (e) {
      open({ ...modal, error: e.message })
    } finally {
      working(false)
    }
  }
  const test = () => {
    menu(false)
    open({ kind: 'simulate' })
  }
  const connectGithub = () => {
    const existing = endpoints.find((ep) => ep.provider === 'github' && ep.enabled)
    if (existing) open({ kind: 'setup', ep: existing })
    else open({ kind: 'edit', github: true })
  }
  function nav(key) {
    const [name, Icon] = pages[key]
    return (
      <a
        key={key}
        className={'nav-item ' + (page === key ? 'active' : '')}
        href={'#' + key}
        aria-current={page === key ? 'page' : undefined}
        onClick={(e) => {
          e.preventDefault()
          go(key)
        }}
        title={name}
      >
        <Icon size={18} />
        <span>{name}</span>
        {counts[key] > 0 && (
          <small aria-hidden="true" title={key === 'dead' ? 'Waiting or quarantined' : name}>
            {counts[key]}
          </small>
        )}
        {key === 'alerts' && alerts.data?.unread > 0 && <small>{alerts.data.unread}</small>}
        {key === 'failures' && summary.data?.failed > 0 && (
          <small title="All unresolved failures">{summary.data.failed}</small>
        )}
      </a>
    )
  }
  const isList = page === 'events' || page === 'failures'
  const ctx = { revision, inspect, replay, mode, refresh }
  return (
    <div className={'shell ' + (mobile ? 'menu-open ' : '') + (collapsed ? 'collapsed' : '')}>
      {mobile && <div className="scrim" onClick={() => menu(false)} />}
      <aside className="sidebar">
        <BrandTitle />
        <nav>
          <h4>Monitor</h4>
          {['overview', 'flow', 'events', 'health', 'anomalies'].map(nav)}
          <h4>Operations</h4>
          {['incidents', 'failures', 'dead', 'alerts'].map(nav)}
          <h4>Developer</h4>
          {['endpoints', 'playground'].map(nav)}
          <button className="nav-item" onClick={test} title="Event simulator">
            <FlaskConical size={18} />
            <span>Event simulator</span>
          </button>
          {nav('guide')}
          {nav('audit')}
        </nav>
        <div className="side-bottom">
          <div className="side-info row">
            <span className="avatar">HP</span>
            <div>
              <strong>My workspace</strong>
              <small>{logout ? 'Administrator' : 'Local workspace'}</small>
            </div>
            {logout && (
              <button className="icon quiet" title="Sign out" onClick={logout}>
                <LogOut size={16} />
              </button>
            )}
          </div>
        </div>
      </aside>
      <div className="content">
        <header className="topbar row">
          <button
            className="icon quiet desktop"
            aria-label="Toggle sidebar"
            onClick={() => collapse(!collapsed)}
          >
            <PanelLeft size={18} />
          </button>
          <button className="icon quiet mobile" aria-label="Open navigation" onClick={() => menu(true)}>
            <Menu size={20} />
          </button>
          <span className="divider" />
          <span className="crumb">Workspace</span>
          <ChevronRight className="crumb" size={14} />
          <strong>{pages[page][0]}</strong>
          <div className="row right">
            <label className="theme-switch" title={'Theme · ' + preference}>
              <ThemeIcon size={17} />
              <select aria-label="Theme" value={preference} onChange={(e) => choose(e.target.value)}>
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
            {!['audit', 'playground'].includes(page) && (
              <div className="switch" aria-label="Traffic mode">
                <button aria-pressed={mode === 'live'} onClick={() => switchMode('live')}>
                  <Radio size={14} />
                  Live
                </button>
                <button aria-pressed={mode === 'demo'} onClick={() => switchMode('demo')}>
                  <FlaskConical size={14} />
                  Demo
                </button>
              </div>
            )}
            <span className={'live row ' + (live ? '' : 'offline')} title="Real-time event updates">
              <i />
              {live ? 'Live updates' : 'Reconnecting'}
            </span>
            <span className="divider" />
            <button
              className="quiet icon"
              title="Refresh data"
              aria-label="Refresh data"
              onClick={() => {
                refresh()
                toast('Refreshing dashboard')
              }}
            >
              <RefreshCw size={16} />
            </button>
          </div>
        </header>
        <main>
          {mode === 'demo' && !['endpoints', 'guide', 'playground', 'audit'].includes(page) && (
            <div className="demo-note row">
              <FlaskConical size={16} />
              Demo mode · Sample and simulated events only
            </div>
          )}
          <div className="heading row spread">
            <div>
              <h1>{pages[page][0]}</h1>
              <p>{pages[page][2]}</p>
            </div>
            <div className="actions row">
              {['overview', 'health'].includes(page) && (
                <Select
                  label="Date range"
                  value={range}
                  options={ranges}
                  onChange={select}
                  icon={CalendarDays}
                />
              )}
              {isList && (
                <Select
                  label="Date range"
                  value={filters.range}
                  options={{ all: 'All time', ...ranges }}
                  icon={CalendarDays}
                  onChange={(r) => update({ ...filters, range: r, page: 1 })}
                />
              )}
              {page === 'endpoints' ? (
                <button className="primary" onClick={() => open({ kind: 'edit' })}>
                  <Plus size={17} />
                  New endpoint
                </button>
              ) : (
                !['playground', 'audit'].includes(page) && (
                  <button className="primary" onClick={test}>
                    <Plus size={18} />
                    Send test event
                  </button>
                )
              )}
            </div>
          </div>
          {config.error && <Pending error={config.error} />}
          {page === 'overview' && (
            <Overview
              {...ctx}
              summary={summary}
              go={go}
              anomalyCount={anomalyCount}
              connect={connectGithub}
              demo={() => switchMode('demo')}
              guide={() => go('guide')}
              range={range}
              browse={(status) => go('events', { range, status })}
            />
          )}
          {page === 'flow' && (
            <Flow key={mode} initial={filters.pin} {...ctx} play={() => go('playground')} />
          )}
          {page === 'anomalies' && <Anomalies key={mode} signals={signals} go={go} />}
          {page === 'incidents' && <Incidents key={mode} {...ctx} go={go} />}
          {page === 'dead' && <DeadLetters key={mode} {...ctx} />}
          {page === 'audit' && <Audit {...ctx} />}
          {page === 'playground' && config.data && (
            <Playground {...ctx} endpoints={endpoints} go={go} activate={() => switchMode('demo')} />
          )}
          {isList && (
            <Events
              key={page + mode}
              {...ctx}
              filters={filters}
              update={update}
              endpoints={endpoints}
              failed={page === 'failures'}
            />
          )}
          {page === 'health' && (
            <Health
              {...ctx}
              range={range}
              endpoints={endpoints}
              browse={(endpointId) => go('events', { endpointId, range })}
              edit={(ep) => open({ kind: 'edit', ep })}
            />
          )}
          {page === 'alerts' && <Alerts {...ctx} alerts={alerts} />}
          {page === 'endpoints' && config.data && (
            <Endpoints
              endpoints={endpoints}
              edit={(ep) => open({ kind: 'edit', ep })}
              setup={(ep) => open({ kind: 'setup', ep })}
              remove={(ep) => open({ kind: 'delete', ep })}
              browse={(endpointId) => go('events', { endpointId })}
            />
          )}
          {page === 'guide' && <Guide endpoints={endpoints} open={() => go('endpoints')} />}
        </main>
      </div>
      {modal?.kind === 'simulate' && (
        <Simulator
          endpoints={endpoints}
          close={close}
          initial={modal.initial}
          saved={(id, text) => {
            switchMode('demo')
            saved(text)
            inspect(id)
          }}
          create={() => go('endpoints')}
        />
      )}
      {modal?.kind === 'inspect' && (
        <Inspector
          key={modal.id}
          {...ctx}
          id={modal.id}
          close={close}
          retest={(initial) => open({ kind: 'simulate', initial })}
          receipts={(q) => go('events', { q })}
        />
      )}
      {modal?.kind === 'setup' && (
        <GitHubSetup
          revision={revision}
          ep={modal.ep}
          close={close}
          openLog={() => {
            switchMode('live')
            go('events', { endpointId: modal.ep._id })
          }}
        />
      )}
      {modal?.kind === 'edit' && (
        <EndpointForm
          initial={modal.ep}
          github={modal.github}
          setup={(ep) => {
            refresh()
            open({ kind: 'setup', ep })
          }}
          close={close}
          targets={config.data?.targets || ['Sandbox']}
          saved={saved}
        />
      )}
      {['delete', 'replay'].includes(modal?.kind) && (
        <Modal
          title={modal.event ? 'Replay event?' : 'Delete endpoint?'}
          close={() => open(modal.previous || null)}
        >
          <div className="modal-body stack">
            {modal.event ? (
              <p>
                Send <strong>{modal.event.type}</strong> to <strong>{modal.event.target}</strong> again with
                its original idempotency key?{' '}
                {modal.event.target !== 'Sandbox' && 'This may repeat an external action.'}
              </p>
            ) : (
              <p>
                Stop receiving events at <strong>/hooks/{modal.ep.slug}</strong>? Existing history and already
                queued deliveries will remain.
              </p>
            )}
            {modal.error && <p className="error">{modal.error}</p>}
          </div>
          <footer className="modal-foot row end">
            <button onClick={() => open(modal.previous || null)}>Cancel</button>
            <button disabled={busy} className={modal.event ? 'primary' : 'danger'} onClick={confirm}>
              {modal.event ? (
                <>
                  <RotateCcw size={16} />
                  Confirm replay
                </>
              ) : (
                'Delete endpoint'
              )}
            </button>
          </footer>
        </Modal>
      )}
      {message && (
        <div className="toast row" role="status">
          <CircleCheck size={17} />
          {message}
          <button className="quiet icon" onClick={() => toast('')}>
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')).render(<App />)
