// Explicit local smoke test. Exercise the real /hooks route and keep the destination on loopback.
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'

const origin = 'http://127.0.0.1:' + Number(process.env.PORT || 4000)
const slug = 'local-probe'
let cookie
async function operator(path, data) {
  const res = await fetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }) },
    body: data && JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  })
  if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
  if (res.status === 204) return
  const value = await res.json()
  if (!res.ok) throw Error(value.error)
  return value
}
try {
  if (process.env.ADMIN_PASSWORD) await operator('login', { password: process.env.ADMIN_PASSWORD })
  const endpoints = await operator('endpoints')
  const ep =
    endpoints.items.find((e) => e.slug === slug) ||
    (await operator('endpoints', { name: 'Local probe', slug, target: 'Sandbox', provider: 'generic' }))
  if (!ep.enabled || ep.target !== 'Sandbox' || ep.provider !== 'generic')
    throw Error('Use an active generic Sandbox endpoint named /hooks/local-probe. No changes made.')
  const { secret } = await operator('endpoints/' + ep._id + '/secret')
  const id = 'probe_' + randomUUID()
  const res = await fetch(origin + '/hooks/' + slug, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
    headers: {
      'content-type': 'application/json',
      'x-hookproof-secret': secret,
      'x-hookproof-require-sandbox': '1',
    },
    body: JSON.stringify({ id, type: 'local.probe', source: 'Local command', sample: true }),
  })
  const receipt = await res.json()
  if (res.status !== 202) throw Error(receipt.error || 'Unexpected response ' + res.status)
  console.log('Live received HTTP 202 · synthetic local.probe · ' + id)
  for (let i = 0; i < 20; i++) {
    await wait(250)
    const record = await operator('events/' + receipt.id)
    if (record.status === 'queued' && i < 19) continue
    console.log('Sandbox result · ' + record.status + (record.code ? ' · HTTP ' + record.code : ''))
    console.log('Open Live → Event log and search for ' + id)
    if (record.status !== 'delivered') process.exitCode = 1
    break
  }
} catch (e) {
  console.error(e.message === 'fetch failed' ? 'Start HookProof in another terminal first.' : e.message)
  process.exitCode = 1
} finally {
  if (cookie) await operator('logout', {}).catch(() => {})
}
