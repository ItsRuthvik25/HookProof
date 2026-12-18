// Sends only to the simulator on this machine. No external provider credentials needed.
const base = 'http://127.0.0.1:' + (process.env.PORT || 4000) + '/api'
let cookie
async function call(path, data) {
  const res = await fetch(base + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
    body: data && JSON.stringify(data),
  })
  if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
  const json = await res.json()
  if (!res.ok) throw new Error(json.error)
  return json
}
try {
  if (process.env.ADMIN_PASSWORD) await call('/login', { password: process.env.ADMIN_PASSWORD })
  const endpoint = (await call('/endpoints')).items.find((e) => e.enabled)
  if (!endpoint) throw new Error('Create or enable an endpoint first.')
  const { id } = await call('/simulate', {
    endpointId: endpoint._id,
    type: 'payment.received',
    scenario: 'duplicate',
    payload: { order_id: 'HP-42', amount: 1499, currency: 'INR' },
  })
  const record = await call('/events/' + id)
  const { items } = await call('/events?mode=demo&q=' + record.eventId)
  console.table(items.map((e) => ({ eventId: e.eventId, status: e.status, http: e.code })))
  console.log('Switch to Demo, open Event log and search for', record.eventId)
} catch (error) {
  console.error(error.message === 'fetch failed' ? 'Start HookProof with npm run dev first.' : error.message)
  process.exitCode = 1
}
