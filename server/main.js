import { emailSender } from './monitor.js'
import { execFile } from 'node:child_process'
import { database } from './database.js'
import { seed } from './seed.js'
import { createApp } from './app.js'
import express from 'express'
import { once } from 'node:events'

const {
  MONGODB_URI,
  ADMIN_PASSWORD,
  FORWARD_TARGETS,
  SEED_DEMO,
  HOST = '127.0.0.1',
  PORT = '4000',
} = process.env
const dev = process.argv.includes('--dev')
const local = ['127.0.0.1', 'localhost', '::1'].includes(HOST)
if (dev && !local) throw new Error('Use npm run build and npm start for external hosting.')
if ((!local || ADMIN_PASSWORD) && (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12))
  throw new Error('Set ADMIN_PASSWORD to at least 12 characters.')
if (!local && !MONGODB_URI) throw new Error('Configure MONGODB_URI before hosting.')
const targets = new Map(Object.entries(JSON.parse(FORWARD_TARGETS || '{}')))
for (const [name, url] of targets) {
  if (!name || name === 'Sandbox' || typeof url !== 'string' || new URL(url).protocol !== 'https:')
    throw new Error('Supply named HTTPS URLs in FORWARD_TARGETS. Sandbox is reserved.')
}
console.log(
  MONGODB_URI ? 'Connecting to MongoDB…' : 'Starting local MongoDB (first run downloads a MongoDB binary)…'
)
const store = await database(MONGODB_URI)
let instance, vite
try {
  if (SEED_DEMO === 'true' || (!MONGODB_URI && SEED_DEMO !== 'false')) await seed(store)
  instance = await createApp(store, {
    password: ADMIN_PASSWORD,
    targets,
    dev,
    sendMail: emailSender(process.env),
  })
  if (dev) {
    const { createServer } = await import('vite')
    vite = await createServer({
      server: { middlewareMode: true, hmr: { server: instance.server, path: '/vite-hmr' } },
    })
    instance.app.use(vite.middlewares)
  } else {
    instance.app.use(express.static('dist'))
  }
  instance.server.listen(Number(PORT), HOST)
  await once(instance.server, 'listening')
  const url = 'http://' + (HOST === '::1' ? '[::1]' : HOST) + ':' + instance.server.address().port
  console.log('HookProof running at ' + url)
  if (dev && process.platform === 'win32' && process.argv.includes('--open')) {
    execFile('explorer.exe', [url], () => {})
  }
} catch (error) {
  await shutdown()
  throw error
}
async function shutdown() {
  await vite?.close()
  await instance?.close()
  await store.close()
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => shutdown().then(() => process.exit(0)))
