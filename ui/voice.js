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
  if (page === 'CZone')
    for (const e of state.devices) {
      const row = append(list, 'article', '')
      append(row, 'b', e.name)
      append(
        row,
        'small',
        e.kind +
          ' · last reported ' +
          (typeof e.state === 'boolean' ? (e.state ? 'on' : 'off') : 'unknown') +
          ' · ' +
          (e.timestamp || 'time unknown'),
      )
      if (e.kind === 'circuit') append(row, 'code', e.slug)
      append(row, 'button', 'Preview status').onclick = () =>
        preview('is the ' + e.name + ' on')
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
window.addEventListener('focus', load)
