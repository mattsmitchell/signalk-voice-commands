const { matchesEquipmentName } = require('./equipment-names')

function volumePattern(direction, synonym) {
  const target = '(?:the )?(?:music|stereo|volume|jams|tunes)'
  return new RegExp(
    `^(?:volume ${direction}|${synonym}|turn (?:${direction} ${target}|${target} ${direction}))$`,
  )
}

const music = [
  [/^crank (?:it up|up (?:the )?(?:jams|music|tunes|stereo|volume)|(?:the )?(?:jams|music|tunes|stereo|volume) up)$/, 'volume_up', 'Volume up'],
  [/^pause(?: (?:the )?music)?$/, 'pause', 'Pause music'],
  [/^(?:resume|play)(?: (?:the )?music)?$/, 'play', 'Resume music'],
  [/^previous (?:song|track)$/, 'previous', 'Previous track'],
  [volumePattern('up', 'louder'), 'volume_up', 'Volume up'],
  [volumePattern('down', 'quieter'), 'volume_down', 'Volume down'],
]
function percent(text) {
  if (/^(?:100|[1-9]?\d)$/.test(text)) return Number(text)
  if (text === 'one hundred') return 100
  const units =
    'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
      ' ',
    )
  if (units.includes(text)) return units.indexOf(text)
  const [ten, one, extra] = text.split(' ')
  const tens = 'twenty thirty forty fifty sixty seventy eighty ninety'
    .split(' ')
    .indexOf(ten)
  const digit = one ? units.indexOf(one) : 0
  if (tens < 0 || extra || (one && (digit < 1 || digit > 9))) return null
  return (tens + 2) * 10 + digit
}

function control(text, equipment, aliases, normalize, modes = []) {
  const zone=require('./fusion-zones').parse(text,percent)
  if(zone)return zone
  for (const [pattern, op, answer] of music) {
    if (pattern.test(text)) return { kind: 'music', op, answer }
  }
  const volume = text.match(
    /^(?:set )?(?:the )?(?:music )?volume (?:to )?(.+?)(?: percent|%)?$/,
  )
  if (volume) {
    const level = percent(volume[1])
    return level === null
      ? null
      : {
          kind: 'music',
          op: 'volume_set',
          level,
          answer: 'Set volume to ' + level + ' percent',
        }
  }

  const mode =
    text.match(
      /^(?:activate|engage|set) (?:the )?(?:czone )?mode (?:to )?(.+)$/,
    ) || text.match(/^(?:activate|engage) (?:the )?(.+?)(?: mode)?$/)
  if (mode) {
    // Compare spoken and joined names, preserving the original CZone slug.
    const key = (name) => normalize(name.replace(/[_-]+/g, ' ')).replace(/ /g, '')
    const wanted = key(mode[1])
    if (!wanted) return null
    const candidates = new Set()
    for (const m of [...modes, ...equipment().filter((d) => d.kind === 'mode')]) {
      if (typeof m.slug !== 'string' || !m.slug) continue
      if (key(m.slug) === wanted || (typeof m.name === 'string' && key(m.name) === wanted))
        candidates.add(m.slug)
    }
    if (candidates.size !== 1) return null
    const [slug] = candidates
    const saved = modes.filter((m) => m.slug === slug)
    if (saved.length > 1) return null
    const label = (saved[0]?.name || slug)
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
    return { kind: 'mode-action', slug, answer: 'Activate ' + label + ' mode' }
  }

  if (/^(?:dim|set|turn on) to /.test(text)) return null
  // Vosk sometimes transcribes "dim" as "damn". Require a named light and units.
  const misheardDim = text.match(
    /^damn (?:the )?(.+? lights?) to (.+?)(?: percent|\s*%)$/,
  )
  const dim = misheardDim || text.match(
    /^(?:dim|lower|set|turn(?: on)?) (?:the )?(.+?) (?:(?:on|down|up) )?(?:at|to) (.+?)(?: percent|\s*%)?$/,
  )
  const before = text.match(/^(?:turn|switch) (on|off) (?:the )?(.+)$/)
  const after = text.match(/^(?:turn|switch) (?:the )?(.+) (on|off)$/)
  if (!before && !after && !dim) return null
  const name = dim?.[1] ?? before?.[2] ?? after[1]
  const names = new Set(
    aliases
      .filter((a) => normalize(a.phrase) === name)
      .map((a) => normalize(a.command.replace(/[_-]+/g, ' '))),
  )
  if (names.size > 1) return null
  const target = [...names][0] ?? name
  const devices = equipment()
  if(target.replace(/ /g,'')==='watermaker' &&
     devices.some(d=>d.slug?.toLowerCase().replace(/[^a-z]/g,'')==='watermakerzion'))return null
  let hits = devices.filter((e) => matchesEquipmentName(e.name, target, normalize))
  // Only vary a final light/lights. Never drop a qualifier like "stove".
  if (!hits.length && !names.size && /\blights?$/.test(target)) {
    const alternate = target.endsWith('lights')
      ? target.slice(0, -1)
      : target + 's'
    hits = devices.filter((e) => matchesEquipmentName(e.name, alternate, normalize))
  }
  if (hits.length !== 1) return null
  const circuit = hits[0]
  if (
    circuit.kind !== 'circuit' ||
    !/^\w+$/.test(circuit.slug) ||
    typeof circuit.state !== 'boolean'
  )
    return null
  if (misheardDim && !/\blights?$/.test(normalize(circuit.name))) return null
  const level = dim ? percent(dim[2]) : null
  if (dim && (level === null || !circuit.dimmable)) return null
  const value = dim ? level / 100 : (before?.[1] ?? after[2]) === 'on'
  const answer = dim
    ? 'Set ' + circuit.name + ' to ' + level + ' percent'
    : 'Turn ' + circuit.name + (value ? ' on' : ' off')
  return {
    kind: 'switch',
    slug: circuit.slug,
    field: dim ? 'brightness' : 'state',
    value,
    answer,
  }
}

function permission(result, options) {
  if (result.instruments?.some((id) => options.actions?.[id] === false))
    return 'One or more requested readings are disabled'
  if(result.kind==='music'&&result.slug&&options.fusionZones!==true)return 'Enable Fusion speaker zones in Music and playback'
  const op = result.kind === 'skip' ? 'next' : result.op || result.instrument
  if (op && options.actions?.[op] === false)
    return 'Voice command disabled for ' + op
  if (result.kind === 'switch') {
    const entries = (options.circuits || []).filter(
      (c) => c.slug === result.slug,
    )
    if (entries.length !== 1 || entries[0].enabled !== true)
      return 'Voice switching disabled for ' + result.slug
    if (result.field === 'brightness' && entries[0].dim !== true)
      return 'Voice dimming disabled for ' + result.slug
  }
  if (result.kind === 'mode-action') {
    const entries = (options.modes || []).filter((m) => m.slug === result.slug)
    if (entries.length !== 1 || entries[0].enabled !== true)
      return 'Voice mode activation disabled for ' + result.slug
  }
  if (
    result.kind === 'music' &&
    result.op.startsWith('volume_') &&
    options.volume !== true
  )
    return 'Voice volume disabled'
  return ''
}

function musicBody(row, options) {
  const op = row.op || 'next'
  const queue = options.queue.trim()
  if (op.startsWith('volume_')) {
    const args = { player_id: options.player?.trim() || queue }
    if (op === 'volume_set') args.volume_level = row.level
    return { command: 'players/cmd/' + op, message_id: row.id, args }
  }
  return {
    command: 'player_queues/' + op,
    message_id: row.id,
    args: { queue_id: queue },
  }
}

module.exports = { control, permission, musicBody }
