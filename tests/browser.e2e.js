import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import express from 'express'
import { chromium } from 'playwright'
import { database } from '../server/database.js'
import { createApp } from '../server/app.js'

test(
  'Dashboard supports endpoint setup, failure recovery, duplicate inspection and mobile navigation',
  { timeout: 60000 },
  async () => {
    const store = await database(undefined, true)
    const app = await createApp(store)
    let browser
    try {
      app.app.use(express.static('dist'))
      app.server.listen(0, '127.0.0.1')
      await once(app.server, 'listening')
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
      const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
      page.setDefaultTimeout(5500)
      const errors = []
      page.on('pageerror', (err) => errors.push(err.message))
      const button = (name) => page.getByRole('button', { name, exact: true })
      const link = (name) => page.getByRole('link', { name, exact: true })
      const text = (s) => page.getByText(s, { exact: true }).first().waitFor()
      const send = async (scenario, type) => {
        await button('Send test event').click()
        await page.getByLabel('Scenario').selectOption(scenario)
        await page.getByLabel('Event type').fill(type)
        await button('Send event').click()
        await page.getByRole('dialog', { name: 'Event details' }).waitFor()
      }
      const status = async (label) => page.locator('dialog .badge').filter({ hasText: label }).waitFor()
      await page.goto('http://127.0.0.1:' + app.server.address().port)
      await text('Live updates')
      await link('Endpoints').click()
      await button('New endpoint').click()
      await page.getByPlaceholder('Order service').fill('Billing')
      await page.getByPlaceholder('order-service').fill('billing')
      await button('Create endpoint').click()
      await text('Billing')
      await button('Show secret').click()
      await page.locator('.snippet pre').waitFor()
      assert.equal((await page.locator('.snippet pre').textContent()).length, 48)
      await link('Overview').click()
      await send('failure', 'checkout.failed')
      await status('Failed')
      await button('Response').click()
      await text(
        'Latest attempt · 503 · ' + (await store.events.findOne({ type: 'checkout.failed' })).duration + ' ms'
      )
      await button('Replay event').click()
      await button('Confirm replay').click()
      await status('Delivered')
      await button('Attempts').click()
      assert.equal(await page.locator('dialog .attempt').count(), 2)
      await button('Close').click()
      await send('duplicate', 'charge.captured')
      await status('Delivered')
      await button('View all receipts').click()
      await text('1–5 of 5 events')
      await page.getByLabel('Filter status').selectOption('duplicate')
      await page.getByLabel('Search events').fill('charge.captured')
      await text('1–4 of 4 events')
      assert.equal(await page.locator('tbody tr').count(), 4)
      await page.locator('tbody tr').first().click()
      await button('Inspect original').click()
      await status('Delivered')
      await button('Close').click()
      await page.setViewportSize({ width: 390, height: 844 })
      await button('Open navigation').click()
      await link('Overview').click()
      await text('Event activity')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
      await send('stale', 'subscription.updated')
      await status('Out of order')
      await button('Close').click()
      await send('transient', 'invoice.issued')
      await status('Delivered')
      await button('Close').click()
      await button('Open navigation').click()
      await link('API guide').click()
      await text('1. Choose a generic JSON endpoint')
      assert.deepEqual(errors, [])
    } finally {
      await browser?.close()
      await app.close()
      await store.close()
    }
  }
)

test(
  'Signed webhook setup, health export, alert inbox, comparison and batch recovery',
  { timeout: 60000 },
  async () => {
    const store = await database(undefined, true)
    const app = await createApp(store)
    let browser
    try {
      app.app.use(express.static('dist'))
      app.server.listen(0, '127.0.0.1')
      await once(app.server, 'listening')
      const base = 'http://127.0.0.1:' + app.server.address().port
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
      const page = await browser.newPage({ viewport: { width: 1366, height: 810 } })
      page.setDefaultTimeout(7000)
      const errors = []
      page.on('pageerror', (err) => errors.push(err.message))
      const click = (name) => page.getByRole('button', { name, exact: true }).click()
      const goto = (key) => page.locator('a[href="#' + key + '"]').click()
      const text = (value) => page.getByText(value, { exact: true }).first().waitFor()
      await page.goto(base)
      await click('Connect GitHub')
      await page.getByPlaceholder('owner/repository').fill('demo/store')
      await page.locator('summary').click()
      await page.getByLabel('Retry strategy').selectOption('fixed')
      await page.getByLabel('Retry HTTP codes').fill('429,503')
      await click('Create endpoint')
      await click('Reveal webhook secret')
      const secret = await page.locator('dialog pre').nth(1).innerText()
      assert.equal(secret.length, 48)
      await click('View live events')
      const { createHmac, randomUUID } = await import('node:crypto')
      const body = JSON.stringify({
        repository: { full_name: 'demo/store' },
        ref: 'refs/heads/main',
        sender: { login: 'demo' },
      })
      const res = await fetch(base + '/hooks/github-live', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Delivery': randomUUID(),
          'X-GitHub-Event': 'push',
          'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex'),
        },
        body,
      })
      assert.equal(res.status, 202)
      await page.locator('tbody .delivered').first().waitFor()
      await page.locator('tbody tr').first().click()
      await text('GitHub HMAC verified')
      await text('demo/store')
      await click('Close')
      await goto('health')
      await text('100.0%')
      const csv = page.waitForEvent('download')
      await click('CSV')
      assert.match((await csv).suggestedFilename(), /live-24h.csv$/)
      await click('Send test event')
      await page.getByLabel('JSON payload').fill('{"amount":12}')
      await click('Send event')
      await page.locator('dialog .badge').filter({ hasText: 'Delivered' }).waitFor()
      await click('Edit a copy in simulator')
      await page.getByLabel('JSON payload').fill('{"amount":"12"}')
      await page.getByLabel('Scenario').selectOption('failure')
      await click('Send event')
      await page.locator('dialog .diagnosis').waitFor()
      await click('Compare')
      await text('Type changed')
      await click('Close')
      await goto('alerts')
      await text('1 unread')
      await click('Mark all read')
      await text('0 unread')
      await goto('events')
      await click('Select page')
      await click('Compare two')
      await text('Type changed')
      await click('Close')
      await goto('failures')
      await click('Select page')
      await click('Replay selected')
      await click('Confirm batch')
      await text('No matching events')
      await click('Live')
      await goto('events')
      await text('1–1 of 1 events')
      await text('push')
      assert.deepEqual(errors, [])
    } finally {
      await browser?.close()
      await app.close()
      await store.close()
    }
  }
)

test(
  'Playground, pinned flow, quarantine, dead-letter recovery, incident resolution and mobile dark mode',
  { timeout: 60000 },
  async () => {
    const store = await database(undefined, true)
    const app = await createApp(store)
    let browser
    try {
      app.app.use(express.static('dist'))
      app.server.listen(0, '127.0.0.1')
      await once(app.server, 'listening')
      const base = 'http://127.0.0.1:' + app.server.address().port
      const ep = await fetch(base + '/api/endpoints', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Training', slug: 'training' }),
      })
      assert.equal(ep.status, 201)
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
      const page = await browser.newPage({ viewport: { width: 1366, height: 810 } })
      page.setDefaultTimeout(6500)
      const errors = []
      page.on('pageerror', (err) => errors.push(err.message))
      const click = (name) => page.getByRole('button', { name, exact: true }).click()
      const goto = (key) => page.locator('a[href="#' + key + '"]').click()
      const text = (value) => page.getByText(value, { exact: true }).first().waitFor()
      await page.goto(base + '/#playground')
      await page.getByLabel('JSON body').fill('{')
      await click('Send request')
      await text('Check JSON syntax in body.')
      await click('Load failure example')
      await click('Generate cURL')
      await page.locator('.snippet pre').waitFor()
      const curl = await page.locator('.snippet pre').innerText()
      assert.ok(
        curl.includes('/api/playground') && curl.includes('[redacted]') && !curl.includes('buyer@example.org')
      )
      await page.getByLabel('Template name').fill('Broken order')
      await click('Save template')
      await text('Broken order')
      // Hold the POST until the in-progress state is visible, independent of network speed.
      const gate = Promise.withResolvers()
      await page.route('**/api/playground', async (route) => {
        if (route.request().method() === 'POST') await gate.promise
        await route.continue()
      })
      try {
        await click('Send request')
        const sending = page.getByRole('button', { name: 'Sending…', exact: true })
        await sending.waitFor()
        assert.equal(await sending.isDisabled(), true)
      } finally {
        gate.resolve()
      }
      await page.locator('.result .failed').waitFor()
      await click('View flow')
      await text('Pinned')
      await text('Moved to dead-letter queue')
      await click('Animate trace')
      await click('Inspect event')
      await click('Timeline')
      await page.locator('dialog .trace-list [data-step=failed]').waitFor()
      await click('Close')
      await goto('dead')
      await click('Review')
      await page.getByLabel('Queue action').selectOption('Quarantined')
      await page.getByLabel('Review note').fill('Check schema')
      await click('Save review')
      await text('No matches in this queue')
      await page.getByLabel('Queue state').selectOption('Quarantined')
      await text('Check schema')
      assert.equal(await page.getByRole('button', { name: 'Replay', exact: true }).count(), 0)
      await click('Review')
      await page.getByLabel('Queue action').selectOption('Waiting')
      await click('Save review')
      await text('No matches in this queue')
      await page.getByLabel('Queue state').selectOption('Waiting')
      await click('Replay')
      await click('Confirm replay')
      await page.locator('dialog .delivered').waitFor()
      await click('Close')
      await goto('incidents')
      await text('Monitoring')
      await click('Investigate')
      await page.locator('dialog select').selectOption('Resolved')
      await page.getByLabel('Investigation or resolution note').fill('Receiver accepted replay')
      await click('Save update')
      await text('0 open incidents')
      await page.getByLabel('Filter incidents').selectOption('resolved')
      await text('Resolved')
      await goto('audit')
      await text('Incident · Resolved')
      await goto('playground')
      const sameId = await page.getByLabel('Playground ID').inputValue()
      await click('Send request')
      await page.locator('.result .delivered').waitFor()
      await click('Send request')
      await page.locator('.result .duplicate').waitFor()
      const receipts = await store.events.find({ eventId: sameId }).toArray()
      assert.equal(receipts.length, 2)
      assert.equal(receipts.filter((e) => e.original).length, 1)
      assert.equal(receipts.flatMap((e) => e.attempts).length, 1)
      await page.getByLabel('Theme', { exact: true }).selectOption('dark')
      await page.reload()
      await page.locator('html[data-theme=dark]').waitFor()
      await page.setViewportSize({ width: 390, height: 844 })
      for (const [key, title] of [
        ['flow', 'Delivery timeline'],
        ['incidents', '0 open incidents'],
        ['playground', 'Request builder'],
        ['anomalies', 'Traffic'],
        ['dead', 'Recovery queue'],
        ['audit', 'Workspace activity'],
      ]) {
        await click('Open navigation')
        await goto(key)
        await text(title)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, key)
      }
      await page.getByLabel('Theme', { exact: true }).selectOption('system')
      await page.emulateMedia({ colorScheme: 'light' })
      await page.locator('html[data-theme=light]').waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await browser?.close()
      await app.close()
      await store.close()
    }
  }
)
