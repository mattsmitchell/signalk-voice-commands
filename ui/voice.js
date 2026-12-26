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
  if(page==='History'){
    const samples=state.rows.filter(r=>r.recording)
    if(samples.length){
      const count=key=>samples.filter(r=>r.recording.winner===key).length
      const unsupported=samples.find(r=>Array.isArray(r.recording.unsupported))?.recording.unsupported
      if(unsupported?.length){
        const details=append(list,"details","")
        append(details,"summary","Latest Vosk unsupported words · "+unsupported.length+" shown (up to 100)")
        append(details,"p",unsupported.join(", "))
      }
      append(list,'p',samples.length+' clips · '+samples.filter(r=>r.recording.whisper&&r.recording.whisper===r.recording.vosk).length+' identical transcripts · '+count('Agreement')+' matching interpretations · '+samples.filter(r=>r.recording.winner==='Whisper'&&r.code!==422&&r.kind!=='rejected').length+' Whisper readings · '+count('Conflict')+' conflicts · '+state.rows.filter(r=>r.autoLearned).length+' learned in recent history')
    }
  }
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
      if(r.recording){
        const a=r.recording
        append(row,'small','Vosk · '+a.vosk+' · '+a.decodeMs+' ms')
        if(a.aisMatch)append(row,'small','Only one name matched AIS · MMSI '+a.aisMatch)
        if(a.whisper||a.error)append(row,'small','Whisper · '+(a.error||a.whisper+' · '+a.whisperMs+' ms'))
        append(row,'small','Recognition · '+a.winner+' · '+a.audioMs+' ms audio')
      }
      if(r.candidates)append(row,'small','Catalogue · '+r.candidates.map(x=>x||'no match').join(' / '))
      if(r.selected)append(row,'small','Selected · '+r.selected)
      if(r.searchMs!=null)append(row,'small','Search '+r.searchMs+' ms'+(r.playbackMs!=null?' · Playback request '+r.playbackMs+' ms':''))
      if(r.autoLearned)append(row,'small','Automatically learned')
      if(r.ai)append(row,'small','Groq · '+(r.ai.label?r.ai.label+' · score '+r.ai.score+'/100':r.ai.reason)+' · '+r.ai.ms+' ms')
      if (r.kind === 'rejected')
        append(row, 'button', 'Try in preview').onclick = () => preview(r.text)
      if (r.code === 422 || r.delivery === 'Rejected 422') {
        if (r.suggestion)
          append(row, 'small', 'Possible match · ' + r.suggestion)
        append(row, 'button', 'Add translation').onclick = () => {
          location.href='dictionary.html?phrase='+encodeURIComponent(r.text)+'&command='+encodeURIComponent(r.suggestion||'')
        }
      }
      append(row, 'div', r.answer)
      append(
        row,
        'small',
        (r.code===422&&r.ai?'Question pending or rejected · Reminder delivery: ':'Delivery: ') +
          r.delivery +
          (r.elapsedMs ? ' · ' + r.elapsedMs + ' ms' : '') +
          (r.ttsMs ? ' · TTS ' + r.ttsMs + ' ms' : ''),
      )
      const d = append(row, 'details', '')
      append(d, 'summary', 'Transaction')
      if(r.aisStats){
        const s=r.aisStats
        append(d,'div','AIS · '+s.total+' contacts · '+s.recent+' recent · '+s.stale+' older than 3 min · '+s.invalid+' invalid · '+s.unnamed+' unnamed')
        append(d,'div','Oldest valid report '+s.oldestSeconds+' s · Server uptime '+s.uptime+' s')
        if(s.reports){
          append(d,'div','MMSI '+s.mmsi)
          for(const r of s.reports)append(d,'div',r.field+' · '+r.source+' · '+r.age+' s old')
        }else if(s.mmsi)append(d,'div','MMSI '+s.mmsi+' · '+s.source+' · '+s.age+' s old')
      }
      if(r.dictionaryId)append(d,'div','Dictionary · '+r.dictionaryId)
      if(r.learningSuggestion)append(d,'div','Suggested correction for '+r.learningSuggestion)
      append(d, 'div', r.id + ' · ' + (r.route || 'voice.command'))
    }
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
    const previous = state
    state = await get('overview')
    el('#dictionary').textContent='Dictionary · '+(state.pending||0)+' pending'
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
