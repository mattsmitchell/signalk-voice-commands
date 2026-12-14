const byId = (id) => document.getElementById(id)
const message = byId('message'),
  save = byId('save'),
  refresh = byId('refresh')
let base,
  draft,
  overview,
  catalog,
  dirty = false
function add(parent, tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  parent.append(node)
  return node
}
async function read(path) {
  const res = await fetch(path, { cache: 'no-store', redirect: 'error' })
  if (!res.ok) throw Error('HTTP ' + res.status)
  return res.json()
}
function flag(parent, label, checked, change) {
  const wrap = add(parent, 'label', '')
  const box = add(wrap, 'input', '')
  box.type = 'checkbox'
  box.checked = checked
  add(wrap, 'span', label)
  box.onchange = () => {
    change(box.checked)
    dirty = true
    save.disabled = false
    message.textContent = 'Unsaved changes'
    update()
  }
  return box
}
const groups = byId('groups')
let updates = []
function update() {
  updates.forEach((fn) => fn())
}
function group(title, items, open, render) {
  const section = add(groups, 'details', '')
  section.open = open
  const summary = add(section, 'summary', '')
  const bar = add(section, 'nav', '')
  const all = add(bar, 'button', 'Check all shown')
  const none = add(bar, 'button', 'Clear shown')
  const body = add(section, 'div', '')
  body.className = 'scroll'
  const rows = items.map((item) => {
    const row = add(body, 'article', '')
    const label = add(row, 'div', '')
    add(label, 'b', item.name)
    add(
      label,
      'small',
      (item.detail || '') + (item.available === false ? ' · Unavailable' : ''),
    )
    const boxes = render(row, item)
    return { row, boxes, search: label.textContent.toLowerCase() }
  })
  if (!rows.length) add(body, 'p', 'No actions discovered.')
  function bulk(on) {
    for (const { row, boxes } of rows) {
      if (row.hidden) continue
      // Bulk circuit selection only changes on/off. Dimming is individually granted.
      const box = boxes[0]
      if (box.disabled || box.checked === on) continue
      box.checked = on
      box.onchange()
    }
  }
  all.onclick = () => bulk(true)
  none.onclick = () => bulk(false)
  updates.push(() => {
    const filter = byId('filter').value.trim().toLowerCase()
    for (const { row, search } of rows) row.hidden = !search.includes(filter)
    summary.textContent =
      title +
      ' · ' +
      rows.filter((r) => r.boxes[0].checked).length +
      ' of ' +
      rows.length +
      ' enabled'
  })
}
function equipmentRow(row, d) {
  const key = d.kind + 's'
  const entries = (draft[key] || []).filter((e) => e.slug === d.slug)
  const edit =
    entries.length === 1 ? { ...entries[0] } : { slug: d.slug, enabled: false }
  if (d.kind === 'mode') edit.name = d.name
  function record() {
    draft[key] = [...(draft[key] || []).filter((e) => e.slug !== d.slug), edit]
  }
  let dim
  const enabled = flag(
    row,
    d.kind === 'mode' ? 'Activate' : 'On/off',
    edit.enabled === true,
    (on) => {
      edit.enabled = on
      if (!on && d.kind === 'circuit') edit.dim = false
      if (dim) {
        dim.disabled = !on
        if (!on) dim.checked = false
      }
      if (!d.available && !on) enabled.disabled = true
      record()
    },
  )
  enabled.disabled = !d.available && !enabled.checked
  if (d.dimmable && d.kind === 'circuit') {
    dim = flag(row, 'Dim', enabled.checked && edit.dim === true, (on) => {
      edit.dim = on
      record()
    })
    dim.disabled = !enabled.checked || !d.available
  }
  return [enabled, dim]
}
function render() {
  const opened = [...groups.children].map((n) => n.open)
  groups.replaceChildren()
  updates = []
  const devices = discover(overview.devices, catalog, draft)
  for (const [i, kind] of ['circuit', 'mode'].entries()) {
    const items = devices
      .filter((d) => d.kind === kind)
      .map((d) => ({ ...d, detail: d.slug }))
    group(
      i ? 'CZone modes' : 'CZone circuits',
      items,
      opened[i] ?? true,
      equipmentRow,
    )
  }
  const music = Object.entries(musicActions).map(([id, name]) => ({
    id,
    name,
    detail: id.startsWith('volume_') ? 'Volume' : 'Transport',
  }))
  function actionRow(row, item) {
    const allowed = draft.actions?.[item.id] ?? true
    return [
      flag(row, 'Allow', allowed, (on) => {
        draft.actions = { ...draft.actions, [item.id]: on }
      }),
    ]
  }
  group('Music Assistant', music, opened[2] ?? false, actionRow)
  group(
    'Navigation and instruments',
    overview.instruments,
    opened[3] ?? false,
    actionRow,
  )
  add(
    groups,
    'p',
    'Music and volume also require their master switches in Signal K settings. Check all applies to visible rows. Enable dimming individually.',
  )
  update()
}
async function load() {
  refresh.disabled = true
  try {
    const [current, info, cz] = await Promise.all([
      read('../config'),
      read('../overview'),
      read('../../signalk-czone/circuits').catch(() => null),
    ])
    if (!current.configuration || !Array.isArray(info.instruments))
      throw Error('Check the plugin version and administrator login.')
    if (!dirty) {
      base = current.configuration
      draft = JSON.parse(JSON.stringify(base))
    }
    overview = info
    catalog = cz
    render()
    message.textContent =
      (cz
        ? 'CZone catalogue loaded.'
        : 'Using Signal K paths. CZone catalogue unavailable.') +
      (dirty ? ' Unsaved changes retained.' : '')
  } catch (error) {
    message.textContent = 'Discovery failed. ' + error.message
  } finally {
    refresh.disabled = false
  }
}
save.onclick = async () => {
  save.disabled = true
  refresh.disabled = true
  groups.inert = true
  try {
    const current = await read('../config')
    if (JSON.stringify(current.configuration) !== JSON.stringify(base))
      throw Error(
        'Settings changed elsewhere. Reload the page before editing again.',
      )
    const result = await fetch('../config', {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...current, configuration: draft }),
    })
    if (!result.ok) throw Error('HTTP ' + result.status)
    base = JSON.parse(JSON.stringify(draft))
    dirty = false
    message.textContent = 'Saved. Signal K is reloading Voice Commands.'
  } catch (error) {
    message.textContent = 'Save failed. ' + error.message
    save.disabled = false
  } finally {
    groups.inert = false
    refresh.disabled = false
  }
}
byId('filter').oninput = update
byId('expand').onclick = () => {
  for (const section of groups.querySelectorAll('details')) section.open = true
}
byId('collapse').onclick = () => {
  for (const section of groups.querySelectorAll('details')) section.open = false
}
refresh.onclick = load
window.addEventListener('beforeunload', (e) => {
  if (dirty) {
    e.preventDefault()
    e.returnValue = ''
  }
})
load()
