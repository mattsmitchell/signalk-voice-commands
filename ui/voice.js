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
      if (r.code === 422 || r.delivery === 'Rejected 422') {
        if (r.suggestion)
          append(row, 'small', 'Possible match · ' + r.suggestion)
        append(row, 'button', 'Create alias').onclick = () => createAlias(r)
      }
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
function createAlias(row) {
  const dialog = append(document.body, 'dialog', '')
  append(dialog, 'h2', 'Create question alias')
  append(dialog, 'p', row.text)
  const select = append(dialog, 'select', '')
  select.setAttribute('aria-label', 'Question')
  append(select, 'option', 'Choose a question').value = ''
  for (const question of state.questions)
    append(select, 'option', question).value = question
  select.value = row.suggestion || ''
  const info = append(
    dialog,
    'p',
    'Only this exact phrase will use the selected question.',
  )
  const save = append(dialog, 'button', 'Save alias')
  const cancel = append(dialog, 'button', 'Cancel')
  dialog.onclose = () => dialog.remove()
  cancel.onclick = () => dialog.close()
  save.onclick = async () => {
    if (!select.value) {
      info.textContent = 'Choose a question first.'
      return
    }
    save.disabled = true
    try {
      const current = await get('config')
      const config = current.configuration
      const aliases = config.aliases || []
      const clean = (s) =>
        s
          .toLowerCase()
          .replace(/[?!.,]/g, ' ')
          .trim()
          .replace(/\s+/g, ' ')
          .replace(/^(?:(?:ok|okay|hey) )?sugar shack /, '')
          .replace(/^please | please$/g, '')
      if (aliases.some((a) => clean(a.phrase) === row.text))
        throw Error(
          'This phrase already has an alias. Review it in plugin settings.',
        )
      const preview = await get('preview?text=' + encodeURIComponent(row.text))
      if (preview.kind)
        throw Error('This phrase is already recognised. Try Preview.')
      config.aliases = [...aliases, { phrase: row.text, command: select.value }]
      const response = await fetch('../config', {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(current),
      })
      if (!response.ok) throw Error('HTTP ' + response.status)
      info.textContent =
        'Saved. Signal K is reloading the plugin. Try the phrase again.'
      cancel.textContent = 'Close'
      select.disabled = true
    } catch (error) {
      info.textContent = error.message
      save.disabled = false
    }
  }
  dialog.showModal()
}
async function load() {
  try {
    const previous = state
    state = await get('overview')
    el('#status').textContent = state.active
      ? 'v' +
        state.version +
        ' · Listening on voice.command · Speech ' +
        (state.speak ? 'on' : 'off') +
        ' · Music ' +
        (state.musicStatus || (state.music ? 'ready' : 'off')) +
        ' · APK compatibility ' +
        (state.legacy ? 'on' : 'off')
      : 'Plugin disabled'
    if (!previous || JSON.stringify(state) !== JSON.stringify(previous))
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
  'Power summary',
  'Which lights are on?',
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
setInterval(() => {
  if (!document.hidden && page === 'History') load()
}, 5000)
const execute = el('#execute')
execute.onclick = async () => {
  const text = el('#phrase').value.trim()
  if (!text || execute.disabled) return
  const output = el('output')
  execute.disabled = true
  output.textContent = 'Sending live command…'
  try {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
    const value = {
      text,
      id,
      deviceId: 'web-console',
      issuedAt: new Date().toISOString(),
    }
    const response = await fetch('/signalk/v1/api/vessels/self/voice/command', {
      method: 'PUT',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value }),
      signal: AbortSignal.timeout(10000),
    })
    if (response.status === 401 || response.status === 403)
      throw Error('Check your Signal K login and permissions.')
    let result = await response.json()
    for (let i = 0; result.state === 'PENDING' && i < 12; i++) {
      output.textContent = 'Pending · ' + text
      if (!/^[a-z0-9-]+$/i.test(result.requestId)) break
      await new Promise((resolve) => setTimeout(resolve, 650))
      const poll = await fetch('/signalk/v1/requests/' + result.requestId, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      })
      if (!poll.ok) break
      result = await poll.json()
    }
    output.textContent = [
      result.state,
      result.statusCode || response.status,
      result.message,
    ]
      .filter(Boolean)
      .join(' · ')
  } catch (error) {
    output.textContent = 'Check History before repeating. ' + error.message
  } finally {
    execute.disabled = false
    load()
  }
}
