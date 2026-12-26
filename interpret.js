const { canonical, special, questions } = require('./questions')
const { control } = require('./controls')
const { cleanName, matchesEquipmentName } = require('./equipment-names')
const normalize = (s) =>
  s
    .toLowerCase()
    .replace(/[?!.,]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^(?:(?:ok|okay|hey) )?sugar shack /, '')
    .replace(/^please | please$/g, '')
const measures = [
  [
    /^(?:battery status|how are (?:the |our )?(?:house )?batteries|state of charge|battery percentage)$/,
    'House batteries',
    'electrical.batteries.0.capacity.stateOfCharge',
    100,
    0,
    'percent',
  ],
  [
    /^(?:battery voltage|house voltage)$/,
    'House battery voltage',
    'electrical.batteries.0.voltage',
    1,
    2,
    'volts',
  ],
  [
    /^(?:battery current|are we charging)$/,
    'House battery current',
    'electrical.batteries.0.current',
    1,
    1,
    'amps',
  ],
  [
    /^(?:speed over ground|how fast are we going|boat speed)$/,
    'Speed over ground',
    'navigation.speedOverGround',
    3600 / 1852,
    1,
    'knots',
  ],
  [
    /^(?:true wind speed|wind speed|how strong is the wind)$/,
    'True wind speed',
    'environment.wind.speedTrue',
    3600 / 1852,
    1,
    'knots',
  ],
  [
    /^(?:true )?wind direction$/,
    'Wind from',
    'environment.wind.directionTrue',
    180 / Math.PI,
    0,
    'degrees true',
  ],
  [
    /^magnetic wind direction$/,
    'Wind from',
    'environment.wind.directionMagnetic',
    180 / Math.PI,
    0,
    'degrees magnetic',
  ],
  [
    /^apparent wind (?:angle|direction)$/,
    'Apparent wind',
    'environment.wind.angleApparent',
    180 / Math.PI,
    0,
    'relative',
  ],
  [
    /^(?:apparent wind speed)$/,
    'Apparent wind speed',
    'environment.wind.speedApparent',
    3600 / 1852,
    1,
    'knots',
  ],
  [
    /^(?:water temperature|sea temperature|how warm is the water)$/,
    'Water temperature',
    'environment.water.temperature',
    1,
    1,
    'degrees Celsius',
  ],
  [/^speed through water$/, 'Speed through water', 'navigation.speedThroughWater', 3600/1852, 1, 'knots'],
  [
    /^(?:course over ground|what is our course)$/,
    'Course over ground',
    'navigation.courseOverGroundTrue',
    180 / Math.PI,
    0,
    'degrees true',
  ],
  [
    /^(?:heading|true heading|what is our heading)$/,
    'Heading',
    'navigation.headingTrue',
    180 / Math.PI,
    0,
    'degrees true',
  ],
  [
    /^(?:depth|water depth|how deep is it)$/,
    'Depth below transducer',
    'environment.depth.belowTransducer',
    1,
    1,
    'metres',
  ],
]
function query(app, text) {
  if (text === 'probe') return 'Probe received'
  const m = measures.find(([re]) => re.test(text))
  if (!m) return null
  const [, label, p, factor, places, unit] = m
  const leaf = app.getSelfPath(p)
  const age = Date.now() - Date.parse(leaf?.timestamp)
  const value = leaf?.value
  if (
    !Number.isFinite(value) ||
    !(age >= -5000 && age <= (p.startsWith('electrical') ? 120000 : 15000)) ||
    (unit === 'percent' && (value < 0 || value > 1))
  )
    return label + ' unavailable or stale.'
  let x = value * factor
  if (unit === 'degrees Celsius') x -= 273.15
  if (unit === 'relative') {
    const angle = ((Math.round(x) % 360) + 360) % 360
    if (angle === 0) return 'Apparent wind from directly ahead.'
    if (angle === 180) return 'Apparent wind from directly astern.'
    return 'Apparent wind from ' + Math.min(angle, 360 - angle) +
      ' degrees to ' + (angle < 180 ? 'starboard.' : 'port.')
  }
  if (unit === 'degrees true' || unit === 'degrees magnetic') x = ((Math.round(x) % 360) + 360) % 360
  if (unit === 'amps')
    return x > 0.05
      ? 'Charging at ' + x.toFixed(1) + ' amps.'
      : x < -0.05
        ? 'Discharging at ' + (-x).toFixed(1) + ' amps.'
        : 'Battery current is near zero.'
  return label + ' ' + x.toFixed(places) + ' ' + unit + '.'
}
function equipment(app) {
  const root = app.getSelfPath('electrical.czone') || {}
  function scan(group, kind) {
    return Object.entries(group || {}).flatMap(([slug, item]) => {
      const leaf = item?.switch?.state
      if (!leaf) return []
      return [
        {
          slug,
          dimmable: Number.isFinite(item?.switch?.brightness?.value),
          name: cleanName(slug),
          kind,
          state: leaf.value,
          timestamp: leaf.timestamp,
        },
      ]
    })
  }
  return [...scan(root, 'circuit'), ...scan(root.modes, 'mode')].sort((a, b) =>
    a.name.localeCompare(b.name),
  )
}
function interpret(app, input, aliases = [], modes = [], options = {}) {
  const original = normalize(input)
  const targets = new Set(
    aliases
      .filter((x) => normalize(x.phrase) === original)
      .map((x) => normalize(x.command)),
  )
  if (targets.size > 1) return null
  const text = canonical(targets.size ? [...targets][0] : original)
  const parts =
    text === 'power summary'
      ? ['battery status', 'solar production']
      : text.split(' and ').map(canonical)
  if (
    parts.length > 1 &&
    parts.length <= 3 &&
    parts.every((part) => questions.some(([key]) => part === key))
  ) {
    const results = [...new Set(parts)].map((part) =>
      interpret(app, part, [], [], options),
    )
    if (results.some((r) => !r)) return null
    return {
      kind: 'summary',
      answer: results.map((r) => r.answer).join(' '),
      instruments: results
        .flatMap((r) => r.instruments || [r.instrument])
        .filter(Boolean),
    }
  }
  const answerText = special(app, text, options, equipment)
  if (answerText) return { kind: 'reading', answer: answerText }
  if (
    /^(?:next (?:song|track)|skip(?: (?:this|the))?(?: song| track)?)$/.test(
      text,
    )
  )
    return { kind: 'skip', answer: 'Next track' }
  const action = control(text, () => equipment(app), aliases, normalize, modes)
  if (action) return action
  if (text === 'test voice' || text === 'test emma')
    return { kind: 'test', answer: 'Voice test successful.' }
  if (
    /^(?:solar production|solar status|how much solar are we (?:making|getting|producing))$/.test(
      text,
    )
  ) {
    let values = Object.values(app.getSelfPath('electrical.solar') || {})
      .map((item) =>
        [item?.panelPower, item?.power].find(
          (v) =>
            Number.isFinite(v?.value) && v.value >= 0 && fresh(v.timestamp),
        ),
      )
      .filter(Boolean)
    if (!values.length) {
      const monitoring = app.getSelfPath('electrical.czone')?.monitoring || {}
      values = [
        'Solar_Port',
        'Solar_Stbd',
        'Solar_Arch_Port',
        'Solar_Arch_Stbd',
      ]
        .map((name) => monitoring[name]?.power)
        .filter(
          (v) =>
            Number.isFinite(v?.value) && v.value >= 0 && fresh(v.timestamp),
        )
    }
    return {
      kind: 'solar',
      answer: values.length
        ? Math.round(values.reduce((s, v) => s + v.value, 0)) +
          ' watts from ' +
          values.length +
          (values.length === 1
            ? ' reporting solar controller.'
            : ' reporting solar controllers.')
        : 'Solar readings unavailable or stale.',
    }
  }
  const target = text.match(/^(?:is|his|are) (?:the )?(.+?) (?:on|off|active)$/)
  if (target) {
    const names = new Set(
      aliases
        .filter((x) => normalize(x.phrase) === target[1])
        .map((x) => normalize(x.command)),
    )
    if (names.size > 1) return null
    const name = names.size ? [...names][0] : target[1]
    const devices = equipment(app)
    let hits = devices.filter((e) => matchesEquipmentName(e.name, name, normalize))
    if (!hits.length && !names.size) {
      const singular = (s) => s.replace(/\blights\b/g, 'light')
      const key = singular(name)
      hits = devices.filter((e) => singular(normalize(e.name)) === key ||
        matchesEquipmentName(e.name.replace(/\blights\b/gi, "light"), key, normalize))
      if (!hits.length && key.endsWith(' light')) {
        const prefix = key.slice(0, -5)
        hits = devices.filter((e) => {
          const label = singular(normalize(e.name))
          return (
            e.kind === 'circuit' &&
            label.startsWith(prefix) &&
            label.endsWith(' light')
          )
        })
      }
    }
    if (hits.length > 1)
      return {
        kind: 'clarification',
        answer:
          'Which one? ' +
          hits
            .slice(0, 4)
            .map((e) => e.name + ' ' + e.kind)
            .join(', ') +
          '?',
      }
    if (!hits.length) return null
    const e = hits[0]
    if (typeof e.state !== 'boolean')
      return { kind: e.kind, answer: e.name + ' status unavailable.' }
    const state = e.state ? 'on' : 'off'
    const verb = /lights$/i.test(e.name) ? ' are ' : ' is '
    return { kind: e.kind, answer: e.name + verb + state + '.' }
  }
  let answer = query(app, text)
  if (!answer) return null
  if (/batteries|battery status/.test(text))
    answer += ' ' + query(app, 'battery current')
  const instrument = measures.find(([pattern]) => pattern.test(text))?.[2]
  return { kind: text === 'probe' ? 'probe' : 'reading', answer, instrument }
}
function fresh(t) {
  const age = Date.now() - Date.parse(t)
  return age >= -5000 && age <= 120000
}
const instruments = measures
  .slice(3)
  .map(([, name, detail]) => ({ id: detail, name, detail }))
module.exports = { normalize, interpret, equipment, instruments }
