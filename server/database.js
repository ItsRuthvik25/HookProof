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
  await Promise.all([
    endpoints.createIndex({ slug: 1 }, { unique: true }),
    events.createIndex(
      { endpointId: 1, eventId: 1 },
      {
        unique: true,
        partialFilterExpression: { original: true },
        name: 'one_original',
      }
    ),
    events.createIndex({ received: -1, _id: -1 }),
    events.createIndex({ originalId: 1 }, { sparse: true }),
    events.createIndex({ status: 1, due: 1 }),
    events.createIndex({ endpointId: 1, received: -1 }),
  ])
  return {
    db,
    events,
    endpoints,
    streams,
    close: async () => {
      await client.close()
      if (instance) await instance.stop()
    },
  }
}
