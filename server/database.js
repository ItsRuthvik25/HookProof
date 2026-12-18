import { MongoClient } from 'mongodb'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

export async function database(uri, temporary = false) {
  let instance
  if (!uri) {
    const { MongoMemoryServer } = await import('mongodb-memory-server-core')
    const dbPath = resolve('.data/mongo')
    if (!temporary) await mkdir(dbPath, { recursive: true })
    instance = await MongoMemoryServer.create({
      binary: { version: process.env.MONGOMS_VERSION || '7.0.24' },
      instance: {
        args: process.platform === 'win32' ? [] : ['--nounixsocket'],
        storageEngine: 'wiredTiger',
        ...(temporary ? {} : { dbPath }),
      },
    })
    uri = instance.getUri('hookproof')
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 })
  await client.connect()
  const db = client.db()
  const events = db.collection('events')
  const endpoints = db.collection('endpoints')
  const streams = db.collection('streams')
  const circuits = db.collection('circuits')
  const alerts = db.collection('alerts')
  const audit = db.collection('audit')
  const incidents = db.collection('incidents')
  const templates = db.collection('templates')
  // Upgrade v1 records before switching the uniqueness boundary.
  await events.updateMany({ mode: { $exists: false } }, [
    { $set: { mode: { $cond: [{ $ifNull: ['$scenario', false] }, 'demo', 'live'] } } },
  ])
  await Promise.all([
    incidents.createIndex({ key: 1 }, { unique: true, partialFilterExpression: { active: true } }),
    incidents.createIndex({ mode: 1, updated: -1 }),
    audit.createIndex({ at: -1 }),
    audit.createIndex({ at: 1 }, { expireAfterSeconds: 90 * 86400 }),
    events.createIndex({ mode: 1, 'dead.state': 1, 'dead.at': -1 }),
    events.createIndex({ mode: 1, updated: -1 }),
    alerts.createIndex({ mode: 1, created: -1 }),
    alerts.createIndex({ created: 1 }, { expireAfterSeconds: 30 * 86400 }),
    events.createIndex({ mode: 1, received: -1, _id: -1 }),
    events.createIndex({ mode: 1, endpointId: 1, type: 1, received: -1 }),
    endpoints.createIndex({ slug: 1 }, { unique: true }),
    events.createIndex(
      { mode: 1, endpointId: 1, eventId: 1 },
      {
        unique: true,
        partialFilterExpression: { original: true },
        name: 'original_per_mode',
      }
    ),
    events.createIndex({ received: -1, _id: -1 }),
    events.createIndex({ originalId: 1 }, { sparse: true }),
    events.createIndex({ status: 1, due: 1 }),
    events.createIndex({ endpointId: 1, received: -1 }),
  ])
  if (await events.indexExists('one_original')) await events.dropIndex('one_original')
  return {
    db,
    incidents,
    audit,
    templates,
    circuits,
    alerts,
    events,
    endpoints,
    streams,
    close: async () => {
      await client.close()
      if (instance) await instance.stop()
    },
  }
}
