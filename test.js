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
test('Sugar Shack switches and solar fallback', () => {
  const { interpret } = require('./interpret')
  const leaf = (value, age = 0) => ({
    value,
    timestamp: new Date(Date.now() - age).toISOString(),
  })
  const light = { switch: { state: leaf(false, 901000) } }
  const monitoring = {
    Solar_Port: { power: leaf(0) },
    Solar_Stbd: { power: leaf(12) },
    Solar_Arch_Port: { power: leaf(30) },
    Solar_Arch_Stbd: { power: leaf(15) },
  }
  const root = { monitoring, Galley_Stove_Light: light }
  const solar = {}
  const ask = (s, a) =>
    interpret(
      { getSelfPath: (p) => (p === 'electrical.czone' ? root : solar) },
      s,
      a,
    )
  const q = 'Is the galley light on?'
  assert.equal(ask(q).answer, 'Galley Stove Light is off.')
  root.Galley_Sink_Lights = light
  assert.equal(ask(q).kind, 'clarification')
  assert.equal(ask('turn on the galley light'), null)
  assert.equal(
    ask(q, [{ phrase: 'galley light', command: 'Galley Stove Light' }]).kind,
    'circuit',
  )
  assert.match(ask('how much solar are we making?').answer, /57 watts from 4/)
  monitoring.Solar_Port.power = leaf(999, 180000)
  assert.match(ask('solar status').answer, /57 watts from 3/)
  solar.a = { power: leaf(9) }
  assert.match(ask('solar status').answer, /9 watts from 1/)
})
test('unchanged galley circuits and modes retain their independent states', () => {
  const { interpret } = require('./interpret')
  const device = (value) => ({
    switch: { state: { value, timestamp: '2020-01-01T00:00:00Z' } },
  })
  const root = {
    Galley_Lights: device(false),
    Galley_Stove_Light: device(true),
    modes: { Sailing: device(true) },
  }
  const app = { getSelfPath: () => root }
  for (const text of ['Are the galley lights on?', 'Is the galley light on?'])
    assert.equal(interpret(app, text).answer, 'Galley Lights are off.')
  assert.equal(
    interpret(app, 'Is the galley stove light on?').answer,
    'Galley Stove Light is on.',
  )
  assert.equal(interpret(app, 'Is sailing active?').answer, 'Sailing is on.')
  root.Galley_Lights.switch.state.value = null
  assert.match(interpret(app, 'Is the galley light on?').answer, /unavailable/)
  assert.equal(interpret(app, 'Is the missing circuit on?'), null)
})
