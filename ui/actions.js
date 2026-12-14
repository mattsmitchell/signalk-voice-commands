const musicActions = {
  play: 'Resume',
  pause: 'Pause',
  next: 'Next track',
  previous: 'Previous track',
  volume_up: 'Volume up',
  volume_down: 'Volume down',
  volume_set: 'Set volume',
}

// Each provider returns stable membership keys, separate from display labels.
// Only CZone has an implemented write contract.
function signalKDevices(devices) {
  return devices.map((d) => ({ ...d, available: typeof d.state === 'boolean' }))
}
function czoneDevices(catalog) {
  return ['circuits', 'modes'].flatMap((group) =>
    (catalog?.[group] || []).map((item) => ({
      kind: group === 'circuits' ? 'circuit' : 'mode',
      slug: item.slug,
      name: item.name,
      dimmable: item.capabilities?.dimmer === true,
      available: true,
    })),
  )
}
function discover(devices, catalog, config) {
  const found = new Map()
  const key = (d) => d.kind + '/' + d.slug
  for (const provider of [signalKDevices(devices), czoneDevices(catalog)]) {
    for (const d of provider) {
      if (!d.slug || typeof d.slug !== 'string') continue
      found.set(key(d), { ...d, name: d.name || d.slug.replace(/_/g, ' ') })
    }
  }
  for (const kind of ['circuit', 'mode']) {
    for (const item of config[kind + 's'] || []) {
      const d = { kind, slug: item.slug }
      if (!found.has(key(d)))
        found.set(key(d), {
          ...d,
          name: item.name || item.slug,
          available: false,
          dimmable: item.dim === true,
        })
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}
if (typeof module !== 'undefined') module.exports = { discover, musicActions }
if (typeof window !== 'undefined') window.signalkVoiceDiscovery = { discover, musicActions }
