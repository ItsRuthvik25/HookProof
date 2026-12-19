import { toolsApi, operatorAudit } from './tools.js'
import { safeEvent } from './privacy.js'
import { githubEvent } from './github.js'
import { operations } from './operations.js'
import { modeSchema } from './validation.js'
import express from 'express'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { Server } from 'socket.io'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { ZodError } from 'zod'
import { endpoint, matches, normalize, problem, simulation, token } from './validation.js'
import { listEvents, summary } from './queries.js'
import { sandbox, delivery } from './delivery.js'

export async function createApp(
  store,
  { password, targets = new Map(), dev = false, retryMs, sendMail, worker = true } = {}
) {
  const app = express()
  const server = createServer(app)
  const receiver = await sandbox()
  const sessions = new Map()
  const cookie = (req) => req.headers.cookie?.match(/(?:^|; *)hp_session=([a-f0-9]+)/)?.[1]
  const authorized = (req) => !password || sessions.get(cookie(req)) > Date.now()
  const allowed = (req) => {
    const { host, origin } = req.headers
    if (!password && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return false
    return !origin || origin === 'http://' + host || origin === 'https://' + host
  }
  const io = new Server(server, {
    serveClient: false,
    allowRequest: (req, cb) => cb(null, allowed(req) && authorized(req)),
  })
  io.use((socket, next) => (authorized(socket.request) ? next() : next(new Error('Sign in required'))))
  const emit = () => io.emit('refresh')
  const engine = delivery(store, receiver, targets, emit, retryMs, sendMail)
  const sweep = setInterval(() => {
    for (const [id, until] of sessions) if (until <= Date.now()) sessions.delete(id)
    for (const s of io.sockets.sockets.values()) if (!authorized(s.request)) s.disconnect(true)
  }, 60000)
  app.use(
    helmet({
      contentSecurityPolicy: dev
        ? false
        : {
            directives: { 'upgrade-insecure-requests': null, 'connect-src': ["'self'", 'ws:', 'wss:'] },
          },
      strictTransportSecurity: false,
    })
  )
  const { endpoints, events } = store
  app.get('/health', async (_, res) => {
    await store.db.command({ ping: 1 })
    res.json({ ok: true })
  })
  app.use('/hooks', (req, res, next) => {
    req.arrived = new Date()
    next()
  })
  app.post(
    '/hooks/:slug',
    rateLimit({ limit: 300, windowMs: 60000 }),
    async (req, res, next) => {
      req.ep = await endpoints.findOne({ slug: req.params.slug, enabled: true, archived: { $ne: true } })
      if (req.ep?.provider === 'github') {
        if (!req.is('application/json')) throw problem(415, 'Use application/json.')
        return next('route')
      }
      if (!matches(req.ep?.secret, req.get('x-hookproof-secret')))
        throw problem(401, 'Invalid endpoint or secret.')
      if (req.get('x-hookproof-require-sandbox') === '1' && req.ep.target !== 'Sandbox')
        throw problem(409, 'Local probe requires a Sandbox destination.')
      if (!req.is('application/json')) throw problem(415, 'Use application/json.')
      next()
    },
    express.json({
      limit: '64kb',
      verify: (req, res, buf) => {
        req.raw = buf.toString('utf8')
      },
    }),
    async (req, res) => {
      const e = await engine.ingest(req.ep, { ...normalize(req), body: req.raw }, null, req.arrived)
      res.status(e.original ? 202 : 200).json({ id: e._id, status: e.status, originalId: e.originalId })
    }
  )

  app.post(
    '/hooks/:slug',
    express.raw({ type: 'application/json', limit: '2mb', inflate: false }),
    async (req, res) => {
      if (req.ep?.provider !== 'github') throw problem(401, 'GitHub endpoint required.')
      const e = await engine.ingest(req.ep, githubEvent(req), null, req.arrived)
      res.status(e.original ? 202 : 200).json({ id: e._id, status: e.status, originalId: e.originalId })
    }
  )
  const api = express.Router()
  app.use('/api', api)
  api.use(
    (req, res, next) => {
      res.set('Cache-Control', 'no-store')
      if (!allowed(req)) throw problem(403, 'Open the dashboard on its configured host.')
      next()
    },
    express.json({ limit: '3mb' })
  )
  const writes = new Set()
  api.use(operatorAudit(store, writes))
  api.get('/session', (req, res) => res.json({ signedIn: authorized(req), protected: !!password }))
  api.post(
    '/login',
    rateLimit({ limit: 10, windowMs: 60000, message: { error: 'Try again in a minute.' } }),
    (req, res) => {
      if (!matches(req.body?.password, password)) throw problem(401, 'Incorrect password.')
      const id = token(),
        maxAge = 12 * 3600000
      sessions.set(id, Date.now() + maxAge)
      res.cookie('hp_session', id, {
        httpOnly: true,
        sameSite: 'strict',
        secure: req.headers.origin?.startsWith('https://'),
        maxAge,
      })
      res.json({ signedIn: true, protected: true })
    }
  )
  api.post('/logout', (req, res) => {
    sessions.delete(cookie(req))
    res.clearCookie('hp_session').sendStatus(204)
  })
  api.use((req, res, next) => (authorized(req) ? next() : next(problem(401, 'Sign in required.'))))
  toolsApi(api, store, engine, emit)
  operations(api, store, engine, emit, sendMail)
  api.get('/summary', async (req, res) =>
    res.json(await summary(store, req.query.range, modeSchema.default('live').parse(req.query.mode)))
  )
  api.get('/events', async (req, res) => res.json(await listEvents(store, req.query)))
  api.get('/events/:id', async (req, res) => {
    const record = await events.findOne({ _id: req.params.id })
    if (!record) throw problem(404, 'Event not found.')
    if (record.original) record.duplicateCount = await events.countDocuments({ originalId: record._id })
    res.json(safeEvent(record))
  })
  api.post('/events/:id/replay', async (req, res) => {
    const record = await engine.replay(req.params.id)
    res.status(202).json({ id: record._id, status: record.status })
  })
  api.get('/endpoints', async (req, res) => {
    const items = await endpoints
      .find({ archived: { $ne: true } }, { projection: { secret: 0 } })
      .sort({ created: 1 })
      .toArray()
    res.json({ items, targets: ['Sandbox', ...targets.keys()] })
  })
  api.get('/endpoints/:id/secret', async (req, res) => {
    const ep = await endpoints.findOne({ _id: req.params.id, archived: { $ne: true } })
    if (!ep) throw problem(404, 'Endpoint not found.')
    res.json({ secret: ep.secret })
  })
  function config(body) {
    const data = endpoint.parse(body)
    if (data.provider === 'generic') data.repository = ''
    if (!data.retryCodes) data.retryCodes = null
    if (data.target !== 'Sandbox' && !targets.has(data.target)) throw problem(400, 'Unknown target.')
    return data
  }
  api.post('/endpoints', async (req, res) => {
    const item = { _id: randomUUID(), ...config(req.body), created: new Date() }
    await endpoints.insertOne({ ...item, secret: token() })
    emit()
    res.status(201).json(item)
  })
  api.put('/endpoints/:id', async (req, res) => {
    const previous = await endpoints.findOne({ _id: req.params.id })
    const settings = config(req.body)
    // A provider change invalidates credentials previously used as plain header tokens.
    if ((previous?.provider ?? 'generic') !== settings.provider) settings.secret = token()
    const item = await endpoints.findOneAndUpdate(
      { _id: req.params.id, archived: { $ne: true } },
      { $set: settings },
      { returnDocument: 'after', projection: { secret: 0 } }
    )
    if (!item) throw problem(404, 'Endpoint not found.')
    emit()
    res.json(item)
  })
  api.delete('/endpoints/:id', async (req, res) => {
    const result = await endpoints.updateOne(
      { _id: req.params.id, archived: { $ne: true } },
      { $set: { archived: true, enabled: false, slug: '_archived-' + req.params.id }, $unset: { secret: '' } }
    )
    if (!result.matchedCount) throw problem(404, 'Endpoint not found.')
    emit()
    res.sendStatus(204)
  })
  api.post('/simulate', async (req, res) => {
    const data = simulation.parse(req.body)
    const ep = await endpoints.findOne({ _id: data.endpointId, enabled: true, archived: { $ne: true } })
    if (!ep) throw problem(404, 'Choose an active endpoint.')
    const id = await engine.simulate(ep, data)
    res.status(201).json({ id })
  })
  api.use(() => {
    throw problem(404, 'API route not found.')
  })
  app.use((err, req, res, next) => {
    if (err instanceof ZodError) {
      const issue = err.issues[0]
      return res.status(400).json({ error: (issue.path.join('.') || 'Input') + ': ' + issue.message })
    }
    if (err.code === 11000) {
      const slugConflict = err.keyPattern?.slug === 1 && Object.keys(err.keyPattern).length === 1
      return res
        .status(409)
        .json({
          error: slugConflict
            ? 'This endpoint path already exists.'
            : 'A record with this unique key already exists.',
        })
    }
    const status = err.status || 500
    if (status >= 500) console.error('Server error', err.message)
    res.status(status).json({
      error:
        status >= 500
          ? 'Unexpected server error.'
          : err.type === 'entity.parse.failed'
            ? 'Invalid JSON.'
            : err.message,
    })
  })
  if (worker) engine.start()
  return {
    app,
    server,
    engine,
    close: async () => {
      clearInterval(sweep)
      await io.close()
      await engine.stop()
      await Promise.allSettled([...writes])
      await receiver.close()
    },
  }
}
