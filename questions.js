// All vocabulary entries resolve to read-only questions. No action parser is invoked here.
const questions = [
  [
    'solar production',
    'how much solar are we making',
    'how much solar are we getting',
    'how much solar are we producing',
    'solar status',
    'how much solar power are we making',
    'how much power are the solar panels producing',
    'solar output',
  ],
  [
    'battery status',
    'how are the batteries',
    'how are our batteries',
    'what is the battery status',
    'what is the state of the batteries',
    'battery level',
  ],
  ['battery voltage', 'house voltage'],
  [
    'battery current',
    'are we charging',
    'are we charging or discharging',
    'are we making more power than we are using',
    'are we using more power than we are making',
  ],
  [
    'power summary',
    'how are we doing on power',
    'how are we doing for power',
    'power status',
    'give me a power report',
  ],
  [
    'which lights are on',
    'which lights are still on',
    'what lights are on',
    'what lights are still on',
  ],
  [
    'power consumption',
    'what is our current power consumption',
    'how much power are we using',
    'how much power are we consuming',
  ],
  [
    'solar today',
    'how much solar have we generated today',
    'how much solar did we make today',
    'how much solar have we made today',
  ],
  ['wind speed', 'true wind speed'],
  ['apparent wind speed'],
  ['wind direction', 'true wind direction', 'where is the wind coming from', 'which direction is the wind coming from', 'what direction is the wind coming from'],
  ['magnetic wind direction'],
  ['apparent wind angle', 'apparent wind direction'],
  ['water depth', 'depth'],
  ['heading', 'true heading'],
  ['speed over ground', 'boat speed','speed','sog','s o g','how fast are we moving','how fast is the boat going'],
  ['water temperature', 'sea temperature'],
  ['course over ground','course','cog','c o g'],
  ['speed through water','speed through the water'],
]
const vocabulary = new Map(
  questions.flatMap(([key, ...rest]) =>
    [key, ...rest].map((phrase) => [phrase, key]),
  ),
)
function canonical(text) {
  const subject = text.replace(
    /^(?:what is|what['’]?s|tell me) (?:the |our )?(?:current )?/,
    '',
  )
  return vocabulary.get(text) || vocabulary.get(subject) || text
}
function suggest(text) {
  if (
    vocabulary.has(text) ||
    /\b(turn|switch|activate|set|dim|play|pause|skip|stop|off|on|not|never|no|yesterday|today|tomorrow)\b/.test(
      text,
    )
  )
    return null
  const words = text.split(' ')
  if (words.length < 4) return null
  const candidates = new Set()
  for (const [phrase, key] of vocabulary) {
    const tokens = phrase.split(' ')
    if (tokens.length !== words.length) continue
    const diff = tokens.filter((word, i) => word !== words[i])
    if (diff.length !== 1) continue
    const expected = diff[0],
      heard = words[tokens.indexOf(expected)]
    if (
      expected.length >= 4 &&
      heard.length >= 2 &&
      expected.slice(0, 2) === heard.slice(0, 2)
    )
      candidates.add(key)
  }
  return candidates.size === 1 ? [...candidates][0] : null
}
function reading(app, path, label, unit) {
  const leaf = path && app.getSelfPath(path)
  const age = Date.now() - Date.parse(leaf?.timestamp)
  if (
    !Number.isFinite(leaf?.value) ||
    leaf.value < 0 ||
    !(age >= -5000 && age <= 120000)
  )
    return label + ' unavailable or stale.'
  return (
    label +
    ' ' +
    (unit === 'watts' ? Math.round(leaf.value) : leaf.value.toFixed(2)) +
    ' ' +
    unit +
    '.'
  )
}
function special(app, text, options, equipment) {
  if (text === 'which lights are on') {
    const lights = equipment(app).filter(
      (e) => e.kind === 'circuit' && /\blights?\b/i.test(e.name),
    )
    if (!lights.length) return 'No CZone light states available.'
    const names = lights.filter((e) => e.state === true).map((e) => e.name)
    const unknown = lights.filter((e) => typeof e.state !== 'boolean').length
    const extra = names.length > 8 ? ' and ' + (names.length - 8) + ' more' : ''
    const answer = names.length
      ? 'Lights last reported on include ' +
        names.slice(0, 8).join(', ') +
        extra +
        '.'
      : 'No lights reported on.'
    return (
      answer + (unknown ? ' Unknown states for ' + unknown + ' lights.' : '')
    )
  }
  if (text === 'power consumption')
    return reading(app, options.consumptionWattsPath, 'Consumption', 'watts')
  if (text === 'solar today')
    return reading(
      app,
      options.todayKwhPath,
      'Solar energy today',
      'kilowatt hours',
    )
  return null
}
module.exports = { canonical, suggest, special, questions }
