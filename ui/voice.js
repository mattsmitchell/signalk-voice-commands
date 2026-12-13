const el = (s) => document.querySelector(s)
let state,
  page = 'History'
async function get(path) {
  const response = await fetch('../' + path, { cache: 'no-store' })
  if (!response.ok) throw Error('HTTP ' + response.status)
  return response.json()
}
function append(parent, tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  parent.append(node)
  return node
}
function render() {
  document
    .querySelectorAll('nav button')
    .forEach((b) => b.setAttribute('aria-pressed', b.dataset.page === page))
  const list = el('#list')
  list.replaceChildren()
  if (!state) return
  if (page === 'History')
    for (const r of state.rows) {
      const row = append(list, 'article', '')
      append(
        row,
        'small',
        new Date(r.at).toLocaleString() +
          ' · ' +
          (r.claimedDeviceId || 'Unknown device') +
          ' (reported)',
      )
      append(row, 'b', r.text)
      if (r.kind === 'rejected')
        append(row, 'button', 'Try in preview').onclick = () => preview(r.text)
      append(row, 'div', r.answer)
      append(
        row,
        'small',
        'Delivery: ' +
          r.delivery +
          (r.elapsedMs ? ' · ' + r.elapsedMs + ' ms' : '') +
          (r.ttsMs ? ' · TTS ' + r.ttsMs + ' ms' : ''),
      )
      const d = append(row, 'details', '')
      append(d, 'summary', 'Transaction')
      append(d, 'div', r.id + ' · ' + (r.route || 'voice.command'))
    }
  if (page === 'CZone') {
    renderPermissions(list)
    return
  }
  if (page === 'Aliases')
    for (const a of state.aliases)
      append(list, 'article', a.phrase + ' → ' + a.command)
  if (!list.children.length)
    append(
      list,
      'article',
      {
        History: 'No accepted commands yet.',
        CZone: 'No CZone switch states found.',
        Aliases: 'No custom phrases configured.',
      }[page],
    )
}
async function renderPermissions(list) {
  const view = append(list, 'div', '')
  const message = append(view, 'p', 'Loading CZone permissions…')
  try {
    const [saved, catalog] = await Promise.all([
      get('config'),
      get('../signalk-czone/circuits'),
    ])
    if (!Array.isArray(catalog.circuits) || !Array.isArray(catalog.modes))
      throw Error('CZone catalogue unavailable')
    if (!view.isConnected) return
    const config = saved.configuration || {}
    const circuitEdits = new Map()
    const modeEdits = new Map()
    message.textContent =
      'Choose which circuits and modes can be controlled by voice.'
    const save = append(view, 'button', 'Save permissions')
    save.disabled = true
    const status = append(view, 'p', '')
    status.setAttribute('role', 'status')
    const search = append(view, 'input', '')
    search.type = 'search'
    search.placeholder = 'Filter circuits or modes'
    search.setAttribute('aria-label', search.placeholder)
    const rows = []
    function checkbox(row, title, checked) {
      const label = append(row, 'label', '')
      const input = append(label, 'input', '')
      input.type = 'checkbox'
      input.checked = checked
      append(label, 'span', ' ' + title)
      return input
    }
    function rowFor(item) {
      const row = append(view, 'article', '')
      const name = item.name || item.slug
      append(row, 'b', name)
      rows.push({ row, text: (name + ' ' + item.slug).toLowerCase() })
      return row
    }
    const sorted = (items) =>
      items
        .filter((item) => typeof item.slug === 'string' && item.slug)
        .sort((a, b) => (a.name || a.slug).localeCompare(b.name || b.slug))
    const modeList = sorted(catalog.modes)
    append(view, 'h2', 'Modes')
    if (!modeList.length) append(view, 'p', 'No CZone modes found.')
    for (const mode of modeList) {
      const row = rowFor(mode)
      const entries = (config.modes || []).filter(
        (item) => item.slug === mode.slug,
      )
      const allowed = checkbox(
        row,
        'Allow activation',
        entries.length === 1 && entries[0].enabled === true,
      )
      allowed.onchange = () => {
        modeEdits.set(mode.slug, {
          slug: mode.slug,
          name: mode.name || mode.slug,
          enabled: allowed.checked,
        })
        save.disabled = false
      }
    }
    const circuits = sorted(catalog.circuits)
    append(view, 'h2', 'Circuits')
    if (!circuits.length) append(view, 'p', 'No CZone circuits found.')
    for (const circuit of circuits) {
      const row = rowFor(circuit)
      const entries = (config.circuits || []).filter(
        (item) => item.slug === circuit.slug,
      )
      const enabled = entries.length === 1 && entries[0].enabled === true
      const onOff = checkbox(row, 'Allow on and off', enabled)
      const dim = circuit.capabilities?.dimmer
        ? checkbox(
            row,
            'Also allow dimming',
            enabled && entries[0].dim === true,
          )
        : null
      function record() {
        if (dim) {
          dim.disabled = !onOff.checked
          if (dim.disabled) dim.checked = false
        }
        circuitEdits.set(circuit.slug, {
          slug: circuit.slug,
          enabled: onOff.checked,
          dim: !!dim?.checked,
        })
        save.disabled = false
      }
      if (dim) {
        dim.disabled = !enabled
        dim.onchange = record
      }
      onOff.onchange = record
      const device = state.devices.find(
        (item) => item.kind === 'circuit' && item.slug === circuit.slug,
      )
      if (device)
        append(row, 'button', 'Preview status').onclick = () =>
          preview('is the ' + device.name + ' on')
    }
    search.oninput = () => {
      const query = search.value.trim().toLowerCase()
      for (const item of rows) item.row.hidden = !item.text.includes(query)
    }
    save.onclick = async () => {
      save.disabled = true
      status.textContent = 'Saving…'
      const inputs = [...view.querySelectorAll('input[type=checkbox]:enabled')]
      for (const input of inputs) input.disabled = true
      try {
        const current = await get('config')
        const configuration = current.configuration || {}
        for (const [key, edits] of [
          ['circuits', circuitEdits],
          ['modes', modeEdits],
        ]) {
          if (!edits.size) continue
          const changed = [...edits.keys()].some((slug) => {
            const entries = (value) =>
              (value || []).filter((item) => item.slug === slug)
            return (
              JSON.stringify(entries(configuration[key])) !==
              JSON.stringify(entries(config[key]))
            )
          })
          if (changed)
            throw Error(
              'Permissions changed in another tab. Refresh before saving.',
            )
          configuration[key] = [
            ...(configuration[key] || []).filter(
              (item) => !edits.has(item.slug),
            ),
            ...edits.values(),
          ]
        }
        const response = await fetch('../config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...current, configuration }),
          redirect: 'error',
        })
        if (!response.ok) throw Error('HTTP ' + response.status)
        for (const key of ['circuits', 'modes'])
          config[key] = configuration[key]
        circuitEdits.clear()
        modeEdits.clear()
        status.textContent =
          'Permissions saved. Signal K is reloading the plugin.'
      } catch (error) {
        save.disabled = false
        status.textContent = 'Could not save permissions. ' + error.message
      } finally {
        for (const input of inputs) input.disabled = false
      }
    }
  } catch (error) {
    message.textContent =
      'Could not load CZone permissions. Sign in as a Signal K administrator and check that CZone is running.'
  }
}

async function load() {
  try {
    state = await get('overview')
    el('#status').textContent = state.active
      ? 'Listening on voice.command · Speech ' +
        (state.speak ? 'on' : 'off') +
        ' · Music ' +
        (state.musicStatus || (state.music ? 'ready' : 'off')) +
        ' · APK compatibility ' +
        (state.legacy ? 'on' : 'off')
      : 'Plugin disabled'
    render()
  } catch {
    el('#status').textContent =
      'Unable to load. Check Signal K admin login and refresh.'
  }
}
async function preview(text) {
  el('#phrase').value = text
  try {
    const r = await get('preview?text=' + encodeURIComponent(text))
    el('output').textContent = r.answer || 'Unknown or ambiguous phrase.'
  } catch {
    el('output').textContent = 'Preview unavailable.'
  }
  el('section').scrollIntoView({ block: 'nearest' })
}
for (const s of [
  'Battery status',
  'Wind speed',
  'Solar production',
  'Water depth',
  'Heading',
])
  append(el('#quick'), 'button', s).onclick = () => preview(s)
el('form').onsubmit = (e) => {
  e.preventDefault()
  preview(el('#phrase').value)
}
el('#reload').onclick = load
document.querySelectorAll('nav button').forEach(
  (b) =>
    (b.onclick = () => {
      page = b.dataset.page
      render()
    }),
)
load()
window.addEventListener('focus', () => {
  if (page !== 'CZone') load()
})
