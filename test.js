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
  assert.equal(
    handlers['voice.command']('', '', { ...v, id: 'disabled' }).statusCode,
    403,
  )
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
test('circuit controls require permission, exact resolution and a timed request', async (t) => {
  const dir = fs.mkdtempSync('/tmp/voice-')
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const calls = [],
    routes = {}
  let handler
  const lamp = { switch: { state: { value: false }, brightness: { value: 0 } } }
  const plugin = require('./')({
    getDataDirPath: () => dir,
    registerActionHandler: (c, k, h) => {
      handler = (v, cb) => h(c, k, v, cb)
    },
    getSelfPath: () => ({
      Salon_Lights: lamp,
      Galley_Stove_Light: lamp,
      modes: { Marina: lamp },
    }),
    putSelfPath: async (...args) => {
      calls.push(args)
      return { state: 'COMPLETED', statusCode: 200 }
    },
  })
  plugin.registerWithRouter({
    get: (k, h) => {
      routes[k] = h
    },
  })
  plugin.start()
  const text = 'turn on salon lights'
  assert.equal(handler(text).statusCode, 403)
  plugin.stop()
  plugin.start({
    circuits: [
      { slug: 'Salon_Lights', enabled: true },
      { slug: 'Marina', enabled: true },
    ],
  })
  assert.equal(handler('turn on galley light').statusCode, 422)
  assert.equal(handler('turn on marina').statusCode, 422)
  assert.equal(handler('dim salon lights to thirty percent').statusCode, 403)
  assert.equal(handler(text).statusCode, 400)
  routes['/preview'](
    { query: { text } },
    { json: (r) => assert.equal(r.value, true) },
  )
  assert.equal(calls.length, 0)
  const v = { id: 'new', issuedAt: new Date().toISOString(), text }
  const reply = await new Promise((resolve) =>
    assert.equal(handler(v, resolve).statusCode, 202),
  )
  assert.equal(reply.statusCode, 200)
  assert.equal(handler(v).statusCode, 200)
  assert.deepEqual(calls, [
    [
      'electrical.czone.Salon_Lights.switch.state',
      true,
      undefined,
      'signalk-czone',
    ],
  ])
  routes['/history'](
    {},
    { json: (rows) => assert.ok(rows.some((r) => r.code === 422)) },
  )
})

test('music request mapping and spoken percentages', () => {
  const { interpret } = require('./interpret')
  const { musicBody, permission } = require('./controls')
  const ask = (s) => interpret({ getSelfPath: () => ({}) }, s)
  for (const [phrase, command] of [
    ['skip', 'player_queues/next'],
    ['pause', 'player_queues/pause'],
    ['resume', 'player_queues/play'],
    ['previous track', 'player_queues/previous'],
    ['volume up', 'players/cmd/volume_up'],
    ['volume down', 'players/cmd/volume_down'],
  ])
    assert.equal(
      musicBody(ask(phrase), { queue: 'q', player: 'p' }).command,
      command,
    )
  const result = ask('set volume to twenty five percent')
  assert.ok(permission(result, {}))
  assert.deepEqual(musicBody(result, { queue: 'q', player: 'p' }).args, {
    player_id: 'p',
    volume_level: 25,
  })
  assert.equal(ask('volume 101'), null)
})

test('dimming accepts named percentage requests without inheriting a circuit', () => {
  const { interpret } = require('./interpret')
  const app = {
    getSelfPath: () => ({
      Salon_Lights: {
        switch: { state: { value: false }, brightness: { value: 0 } },
      },
    }),
  }
  for (const phrase of [
    'dim salon lights to 50%',
    'turn on salon lights to 50%',
    'turn the salon lights on to fifty percent',
    'set the salon lights to 50 %',
  ]) {
    const action = interpret(app, phrase)
    assert.equal(action.field, 'brightness')
    assert.equal(action.value, 0.5)
  }
  assert.equal(interpret(app, 'dim to 50%'), null)
  assert.equal(interpret(app, 'turn on to 50%'), null)
})

test('mode activation uses its own permission and the CZone mode handler', async (t) => {
  const dir = fs.mkdtempSync('/tmp/voice-')
  t.after(() => fs.rmSync(dir, { recursive: true }))
  let handle
  const calls = []
  const plugin = require('./')({
    getDataDirPath: () => dir,
    getSelfPath: () => ({}),
    registerActionHandler: (ctx, route, h) => {
      handle = (v, cb) => h(ctx, route, v, cb)
    },
    putSelfPath: async (...args) => {
      calls.push(args)
      return { state: 'COMPLETED', statusCode: 200 }
    },
  })
  const mode = { slug: 'Marina', name: 'Marina' }
  const text = 'activate marina mode'
  plugin.start({ modes: [{ ...mode, enabled: false }] })
  assert.equal(handle(text).statusCode, 403)
  assert.equal(calls.length, 0)
  plugin.stop()
  plugin.start({ modes: [{ ...mode, enabled: true }] })
  assert.equal(handle(text).statusCode, 400)
  const value = { id: 'marina-test', text, issuedAt: new Date().toISOString() }
  const response = await new Promise((resolve) =>
    assert.equal(handle(value, resolve).statusCode, 202),
  )
  assert.equal(response.statusCode, 200)
  assert.deepEqual(calls, [
    ['electrical.czone.mode.active', 'Marina', undefined, 'signalk-czone'],
  ])
})

test('discovery merges duplicates, retains unavailable grants and keeps mode identity separate', () => {
  const { discover } = require('./ui/actions')
  const devices = [
    { kind: 'circuit', name: 'Salon', slug: 'Salon', state: true },
  ]
  const catalog = {
    circuits: [
      { slug: 'Salon', name: 'Salon', capabilities: { dimmer: true } },
    ],
    modes: [{ slug: 'Salon', name: 'Salon' }],
  }
  const config = { circuits: [{ slug: 'Offline', enabled: true }] }
  const result = discover(devices, catalog, config)
  assert.equal(result.length, 3)
  assert.equal(
    result.find((d) => d.kind === 'circuit' && d.slug === 'Salon').dimmable,
    true,
  )
  assert.equal(result.find((d) => d.slug === 'Offline').available, false)
  assert.equal(discover(devices, null, config).length, 2)
  assert.equal(config.circuits.length, 1)
})
test('independent music and instrument denials and percentage variants', () => {
  const { permission } = require('./controls')
  const { interpret } = require('./interpret')
  const app = {
    getSelfPath: () => ({
      Salon_Lights: {
        switch: { state: { value: true }, brightness: { value: 1 } },
      },
    }),
  }
  for (const phrase of [
    'turn on salon lights at fifty percent',
    'turn salon lights down to 50 percent',
    'set salon lights at 50%',
  ])
    assert.equal(interpret(app, phrase).value, 0.5)
  const opts = { actions: { next: false, 'navigation.headingTrue': false } }
  assert.ok(permission(interpret(app, 'skip'), opts))
  assert.ok(permission(interpret(app, 'heading'), opts))
  assert.equal(permission(interpret(app, 'previous track'), opts), '')
})
test('suggestions require approval and cannot operate equipment', () => {
  const { suggest } = require('./questions')
  const { interpret } = require('./interpret')
  const text = 'how much so are we making'
  const app = { getSelfPath: () => ({}) }
  assert.equal(suggest(text), 'solar production')
  assert.equal(interpret(app, text), null)
  assert.equal(
    interpret(app, text, [{ phrase: text, command: suggest(text) }]).kind,
    'solar',
  )
  for (const phrase of [
    'turn on salon light',
    'skip this son',
    'how much solar are we making today',
    'how much solar are we not making',
  ]) {
    assert.equal(suggest(phrase), null)
  }
})
test('compound questions respect instrument permissions and distinct energy units', () => {
  const { interpret } = require('./interpret'),
    { permission } = require('./controls')
  const leaf = (value) => ({ value, timestamp: new Date().toISOString() })
  const data = {
    'electrical.czone': {
      Salon_Lights: { switch: { state: leaf(true) } },
      Stereo: { switch: { state: leaf(true) } },
    },
    'electrical.solar': { port: { power: leaf(820) } },
    'electrical.batteries.0.current': leaf(-4),
    'electrical.batteries.0.capacity.stateOfCharge': leaf(0.83),
    daily: leaf(2.25),
  }
  const app = { getSelfPath: (path) => data[path] }
  const ask = (text, options) => interpret(app, text, [], [], options)
  assert.match(
    ask('how are we doing on power').answer,
    /83 percent.*Discharging.*820 watts/,
  )
  assert.match(ask('which lights are still on').answer, /Salon Lights/)
  assert.doesNotMatch(ask('which lights are on').answer, /Stereo/)
  assert.equal(ask('battery status and turn on salon lights'), null)
  assert.ok(
    permission(ask('heading and water depth'), {
      actions: { 'navigation.headingTrue': false },
    }),
  )
  assert.match(
    ask('how much solar have we generated today').answer,
    /unavailable/,
  )
  assert.match(
    ask('solar today', { todayKwhPath: 'daily' }).answer,
    /2.25 kilowatt hours/,
  )
  assert.match(ask('power consumption').answer, /unavailable/)
})

test('question prefixes resolve known readings only and keep the depth reference', () => {
  const { interpret } = require('./interpret')
  const app = {
    getSelfPath: (path) =>
      path === 'environment.depth.belowTransducer'
        ? { value: 2.4, timestamp: new Date().toISOString() }
        : undefined,
  }
  const depth = interpret(app, 'water depth')
  assert.match(depth.answer, /below transducer 2.4/)
  for (const phrase of [
    'what is the water depth?',
    "what's our depth",
    'tell me the current water depth',
  ])
    assert.deepEqual(interpret(app, phrase), depth)
  assert.equal(interpret(app, 'what is the skip'), null)
  assert.equal(interpret(app, 'what is the depth below keel'), null)
})

test('wind questions distinguish north references and relative angles', () => {
  const { interpret } = require('./interpret')
  const { permission } = require('./controls')
  const data = {
    directionTrue: 270,
    directionMagnetic: 250,
    angleApparent: -35,
  }
  const app = {
    getSelfPath: (path) => ({
      value: (data[path.split('.').pop()] * Math.PI) / 180,
      timestamp: new Date().toISOString(),
    }),
  }
  const ask = (text) => interpret(app, text)
  const wind = ask('what is the wind direction?')
  assert.equal(wind.answer, 'Wind from 270 degrees true.')
  assert.ok(
    permission(wind, { actions: { 'environment.wind.directionTrue': false } }),
  )
  assert.match(
    ask("what's the magnetic wind direction").answer,
    /250 degrees magnetic/,
  )
  assert.match(
    ask('what is the apparent wind direction').answer,
    /35 degrees to port/,
  )
  assert.match(ask('wind direction and water depth').answer, /270 degrees true/)
  delete data.directionTrue
  assert.match(ask('wind direction').answer, /unavailable/)
})

test('switch and dim accept only the final light/lights variation', () => {
  const { interpret } = require('./interpret')
  const lamp = { switch: { state: { value: false }, brightness: { value: 0 } } }
  const tree = { Galley_Lights: lamp, Galley_Stove_Light: lamp }
  const ask = (text) => interpret({ getSelfPath: () => tree }, text)
  assert.equal(ask('turn on the galley light').slug, 'Galley_Lights')
  assert.equal(ask('dim galley light to 50%').slug, 'Galley_Lights')
  assert.equal(ask('turn off galley stove lights').slug, 'Galley_Stove_Light')
  tree.Galley_Light = lamp
  assert.equal(ask('turn on galley light').slug, 'Galley_Light')
  delete tree.Galley_Light
  delete tree.Galley_Lights
  assert.equal(ask('turn on galley light'), null)
})

test('lower and Vosk dim correction preserve circuit and dimming permissions', () => {
  const { interpret } = require('./interpret')
  const { permission } = require('./controls')
  const lamp = { switch: { state: { value: true }, brightness: { value: 1 } } }
  const app = { getSelfPath: () => ({ Salon_Lights: lamp, Stereo: lamp }) }
  for (const phrase of [
    'lower salon lights to fifty percent',
    'damn salon lights to fifty percent',
    'damn the salon light to 50%',
  ]) {
    const result = interpret(app, phrase)
    assert.equal(result.slug, 'Salon_Lights')
    assert.equal(result.field, 'brightness')
    assert.equal(result.value, 0.5)
    assert.match(permission(result, { circuits: [{ slug: 'Salon_Lights', enabled: true }] }), /dimming disabled/)
  }
  for (const phrase of ['damn salon lights', 'damn salon lights to fifty', 'damn stereo to fifty percent', 'damn salon lights to 101%'])
    assert.equal(interpret(app, phrase), null)
})

test('volume commands accept both word orders and stay separate from switching', () => {
  const { interpret } = require('./interpret')
  const app = { getSelfPath: () => ({ Stereo: { switch: { state: { value: false } } } }) }
  const ask = (phrase) => interpret(app, phrase)
  for (const direction of ['up', 'down']) {
    for (const target of ['music', 'stereo', 'volume']) {
      for (const article of ['', 'the ']) {
        for (const phrase of [
          `turn ${direction} ${article}${target}`,
          `turn ${article}${target} ${direction}`,
        ]) {
          assert.equal(ask(phrase)?.op, `volume_${direction}`, phrase)
        }
      }
    }
  }
  assert.equal(ask('turn up the music and lights'), null)
  const power = ask('turn on the stereo')
  assert.equal(power.kind, 'switch')
  assert.equal(power.slug, 'Stereo')
  assert.equal(power.value, true)
})

test('Day Cruising accepts spoken and joined names and retains explicit grants', () => {
  const { interpret } = require('./interpret')
  const { permission } = require('./controls')
  const lamp = { switch: { state: { value: false } } }
  const app = { getSelfPath: () => ({ modes: { dayCruising: lamp } }) }
  const modes = [{ slug: 'dayCruising', name: 'Day Cruising', enabled: true }]
  const ask = (text, entries = modes) => interpret(app, text, [], entries)
  for (const phrase of [
    'activate day cruising', 'activate dayCruising mode', 'engage day cruising mode',
    'set mode to day cruising', 'activate day cruising mode',
  ]) {
    const result = ask(phrase)
    assert.equal(result.kind, 'mode-action')
    assert.equal(result.slug, 'dayCruising')
    assert.equal(permission(result, { modes }), '')
  }
  const discovered = ask('activate day cruising', [])
  assert.match(permission(discovered, {}), /disabled/)
  assert.equal(ask('activate day cruising', [{ slug: 'Day_Cruising' }]), null)
  for (const text of ['active day cruising mode', 'engage they cruising', 'activate day'])
    assert.equal(ask(text), null)
})

test('exact uppercase circuit words also match independently spelled acronyms', () => {
  const { interpret } = require('./interpret')
  const { permission } = require('./controls')
  const lamp = { switch: { state: { value: false }, brightness: { value: 0 } } }
  const root = {
    SSB_Operation: lamp,
    VHF: lamp,
    AIS: lamp,
    DC_USB_Outlet: lamp,
    LED_Salon_Lights: lamp,
    Stbd_Helm_GPS_Receptacle: lamp,
    Galley_Stove_Light: lamp,
    Solar_Port: lamp,
  }
  const app = { getSelfPath: () => root }
  const ask = text => interpret(app, text)
  for (const [phrase, slug, value] of [
    ['turn on S S B operation', 'SSB_Operation', true],
    ['turn off ssb operation', 'SSB_Operation', false],
    ['switch s s b operation off', 'SSB_Operation', false],
    ['turn on v h f', 'VHF', true],
    ['turn VHF off', 'VHF', false],
    ['turn on a i s', 'AIS', true],
    ['turn on d c USB outlet', 'DC_USB_Outlet', true],
    ['turn on DC u s b outlet', 'DC_USB_Outlet', true],
    ['turn on d c u s b outlet', 'DC_USB_Outlet', true],
    ['turn on dc usb outlet', 'DC_USB_Outlet', true],
    ['turn on l e d salon light', 'LED_Salon_Lights', true],
    ['turn on stbd helm g p s receptacle', 'Stbd_Helm_GPS_Receptacle', true],
  ]) {
    const result = ask(phrase)
    assert.equal(result?.kind, 'switch', phrase)
    assert.equal(result.slug, slug, phrase)
    assert.equal(result.value, value, phrase)
    assert.match(permission(result, {}), /disabled/, phrase)
    assert.equal(permission(result, { circuits: [{ slug, enabled: true }] }), '', phrase)
  }
  const dim = ask('dim l e d salon lights to fifty percent')
  assert.equal(dim.slug, 'LED_Salon_Lights')
  assert.equal(dim.field, 'brightness')
  assert.equal(dim.value, 0.5)
  assert.match(permission(dim, { circuits: [{ slug: dim.slug, enabled: true }] }), /dimming disabled/)
  assert.equal(ask('is the s s b operation on').answer, 'SSB Operation is off.')
  for (const phrase of [
    'turn on g p s', // No standalone GPS circuit; a qualified receptacle is not a match.
    'turn on s s b', // Short spoken alias does not become a write alias.
    'turn on v h',
    'turn on galley light', // Never drop a qualifier.
    'turn on s o l a r port', // Ordinary mixed-case names aren't acronyms.
    'turn on sol ar port', // Never join arbitrary words.
  ]) assert.equal(ask(phrase), null, phrase)
})

test('acronym alias collisions remain ambiguous even with an exact named match', () => {
  const { interpret } = require('./interpret')
  const lamp = { switch: { state: { value: false } } }
  const app = { getSelfPath: () => ({ SSB_Operation: lamp, S_S_B_Operation: lamp }) }
  assert.equal(interpret(app, 'turn on s s b operation'), null)
  assert.equal(interpret(app, 'turn on ssb operation').slug, 'SSB_Operation')
})

test('spelled acronym writes use the original exact slug and permission', async t => {
  const dir = fs.mkdtempSync('/tmp/voice-acronym-')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const lamp = { switch: { state: { value: false } } }
  const calls = []
  let handler
  const plugin = require('./')({
    getDataDirPath: () => dir,
    getSelfPath: () => ({ SSB_Operation: lamp, VHF: lamp }),
    registerActionHandler: (c, k, h) => { handler = (v, cb) => h(c, k, v, cb) },
    putSelfPath: async (...args) => {
      calls.push(args)
      return { state: 'COMPLETED', statusCode: 200 }
    }
  })
  plugin.start({ circuits: [{ slug: 'SSB_Operation', enabled: true }] })
  t.after(() => plugin.stop())
  const v = text => ({ id: text.replaceAll(" ", "-"), issuedAt: new Date().toISOString(), text })
  assert.equal(handler(v('turn on v h f')).statusCode, 403)
  const reply = await new Promise(resolve => {
    assert.equal(handler(v('turn on s s b operation'), resolve).statusCode, 202)
  })
  assert.equal(reply.statusCode, 200)
  assert.deepEqual(calls, [['electrical.czone.SSB_Operation.switch.state', true, undefined, 'signalk-czone']])
})

test('speech formatting spells known initialisms but preserves punctuation and ordinary names', () => {
  const { spellSpeechAcronyms } = require('./equipment-names')
  const plain = 'VHF is on. SSB Operation, AIS/GPS and USB are off. 120V, A M, Port-side, Vhf.'
  const spoken = 'V H F is on. S S B Operation, A I S/G P S and U S B are off. 120V, A M, Port-side, Vhf.'
  assert.equal(spellSpeechAcronyms(plain), spoken)
  assert.equal(spellSpeechAcronyms(spoken), spoken)
})

test('Boaty sends spelled acronyms only to Emma without changing the displayed reply or history', async (t) => {
  const dir = fs.mkdtempSync('/tmp/boaty-speech-')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const routes = {}
  const root = { VHF: { switch: { state: { value: true } } } }
  let handler
  const plugin = require('./')({
    getDataDirPath: () => dir,
    registerActionHandler: (ctx, key, h) => { handler = (v) => h(ctx, key, v) },
    getSelfPath: (key) => key === 'electrical.czone' ? root : undefined
  })
  plugin.registerWithRouter({get:(key, h)=>routes[key]=h})
  let spoken
  t.mock.method(global, 'fetch', async (url, opt) => {
    if (url.endsWith('/status')) return { ok: true, json: async () => ({ busy: false }) }
    assert.ok(url.endsWith('/say'))
    spoken = JSON.parse(opt.body)
    return { ok: true, json: async () => ({ status: 'ok', cached: true }) }
  })
  plugin.start({ speak: true })
  t.after(() => plugin.stop())
  const reply = handler({ id: 'vhf-readback', text: 'is the v h f on' })
  assert.equal(reply.message, 'VHF is on.')
  await new Promise(setImmediate)
  assert.deepEqual(spoken, { source: 'voice', text: 'V H F is on.' })
  routes['/history']({}, {json:(rows) => assert.equal(rows.find(r=>r.id==='vhf-readback').answer, 'VHF is on.')})
})

test('uppercase labels and vessel names are words unless explicitly listed for speech',()=>{
  const {spellSpeechAcronyms}=require('./equipment-names')
  const plain='GPS, VHF, SSB. RADAR ON, SONAR OFF. PICKLED CATFISH, GALLEY LIGHTS, UNKNOWN. MMSI, AC/DC, AM, PM.'
  const expected='G P S, V H F, S S B. RADAR ON, SONAR OFF. PICKLED CATFISH, GALLEY LIGHTS, UNKNOWN. M M S I, A C/D C, A M, P M.'
  assert.equal(spellSpeechAcronyms(plain),expected)
  assert.equal(spellSpeechAcronyms(expected),expected)
})
