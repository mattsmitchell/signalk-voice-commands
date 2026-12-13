const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs')
test('query, stale data, quiet probe, duplicate across restart, no controls', async (t) => {
  const dir = fs.mkdtempSync('/tmp/boaty-')
  t.after(() => fs.rmSync(dir, { recursive: true }))
  let handler,
    count = 0
  const app = {
    getDataDirPath: () => dir,
    getSelfPath: (p) => ({
      value: p.includes('speed') ? 1852 / 3600 : 0.92,
      timestamp: p.includes('depth') ? '2000-01-01' : new Date().toISOString(),
    }),
    registerActionHandler: (ctx, p, h) => {
      assert.equal(p, 'voice.command')
      handler = (v) => h(ctx, p, v)
    },
  }
  let plugin = require('./')(app)
  plugin.start()
  assert.match(handler('how fast are we going').message, /1.0 knots/)
  assert.match(handler('depth').message, /stale/)
  assert.equal(handler('turn on lights').statusCode, 422)
  assert.equal(
    handler({ id: 'expired', text: 'depth', issuedAt: '2001-01-01' })
      .statusCode,
    408,
  )
  plugin.stop()
  t.mock.method(global, 'fetch', async (url) => {
    if (url.endsWith('/say')) count++
    return { ok: true, json: async () => ({ busy: false, status: 'ok' }) }
  })
  plugin.start({ speak: true })
  handler('probe')
  const cmd = { id: 'a', deviceId: 'test', text: 'battery status' }
  assert.match(handler(cmd).message, /92 percent/)
  handler(cmd)
  await new Promise(setImmediate)
  assert.equal(count, 1)
  plugin.stop()
  plugin = require('./')(app)
  plugin.start({ speak: true })
  handler(cmd)
  await new Promise(setImmediate)
  assert.equal(count, 1)
  assert.equal(handler({ ...cmd, text: 'depth' }).statusCode, 409)
})
test('discovery, aliases, ambiguous matches and solar totals', () => {
  const { interpret, equipment } = require('./interpret')
  const leaf = (value) => ({ value, timestamp: new Date().toISOString() })
  const light = { switch: { state: leaf(true) } }
  const app = {
    getSelfPath: (p) =>
      p === 'electrical.czone'
        ? { Galley_Lights: light, modes: { Sailing: light } }
        : {
            a: { power: leaf(5), panelPower: leaf(70) },
            b: { power: leaf(30) },
          },
  }
  assert.equal(equipment(app).length, 2)
  assert.match(
    interpret(app, 'kitchen', [
      { phrase: 'kitchen', command: 'are the galley lights on' },
    ]).answer,
    /on/,
  )
  assert.equal(interpret(app, 'is sailing active').kind, 'mode')
  assert.match(interpret(app, 'solar status').answer, /100 watts/)
  assert.equal(
    interpret(app, 'kitchen', [
      { phrase: 'kitchen', command: 'depth' },
      { phrase: 'kitchen', command: 'heading' },
    ]),
    null,
  )
})
test('music opt-in, dry run, duplicate suppression and no retry on 400', async (t) => {
  const dir = fs.mkdtempSync('/tmp/boaty-'),
    handlers = {},
    routes = {}
  const prev = process.env.MA_TOKEN
  process.env.MA_TOKEN = 'test'
  t.after(() => {
    fs.rmSync(dir, { recursive: true })
    if (prev === undefined) delete process.env.MA_TOKEN
    else process.env.MA_TOKEN = prev
  })
  const p = require('./')({
    getDataDirPath: () => dir,
    registerActionHandler: (ctx, key, h) => (handlers[key] = h),
  })
  p.registerWithRouter({ get: (k, h) => (routes[k] = h) })
  p.start()
  const v = { text: 'skip this song', id: 'once' }
  assert.equal(handlers['voice.command']('', '', v).statusCode, 403)
  p.stop()
  p.start({ music: true, queue: 'demo', legacy: true })
  let posts = 0
  t.mock.method(global, 'fetch', async (url, opt) => {
    if (url.endsWith('/status'))
      return { ok: true, json: async () => ({ busy: false }) }
    assert.equal(JSON.parse(opt.body).args.queue_id, 'demo')
    posts++
    return { ok: false, status: 400 }
  })
  routes['/preview'](
    { query: v },
    { json: (r) => assert.equal(r.kind, 'skip') },
  )
  assert.equal(posts, 0)
  const h = handlers['commands.voiceAssistant.command']
  const reply = await new Promise((resolve) =>
    assert.equal(h('', 'legacy', v, resolve).statusCode, 202),
  )
  assert.equal(reply.statusCode, 502)
  assert.equal(h('', 'legacy', v).statusCode, 409)
  assert.equal(posts, 1)
})
