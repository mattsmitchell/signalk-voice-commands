// Signal K Admin UI classic Module Federation entry point.
var signalk_voice_commands = (function () {
  const root = '/plugins/signalk-voice-commands/'
  async function read(path) {
    const response = await fetch(path, { cache: 'no-store', redirect: 'error' })
    if (!response.ok) throw Error('HTTP ' + response.status)
    return response.json()
  }
  function PluginConfigurationPanel({ configuration = {}, save }) {
    const React = globalThis.__SK_REACT__ || globalThis.React
    const h = React.createElement
    const [draft, setDraft] = React.useState(configuration)
    const [dirty, setDirty] = React.useState(false)
    const [filter, setFilter] = React.useState('')
    const [data, setData] = React.useState(null)
    const [busy, setBusy] = React.useState(false)
    const [message, setMessage] = React.useState('')
    const [revision, reload] = React.useState(0)
    const baseline = React.useRef(configuration)
    React.useEffect(() => {
      if (!dirty) {
        baseline.current = configuration
        setDraft(configuration)
      }
    }, [configuration])
    React.useEffect(() => {
      let live = true
      setMessage('Discovering equipment…')
      Promise.all([
        import(root + 'ui/actions.js'),
        read(root + 'overview'),
        read('/plugins/signalk-czone/circuits').catch(() => null),
      ])
        .then(([, overview, catalog]) => {
          if (!live) return
          setData({ overview, catalog })
          setMessage(
            catalog
              ? ''
              : 'CZone catalogue unavailable. Showing Signal K paths and saved permissions.',
          )
        })
        .catch((error) => {
          if (live) setMessage('Discovery failed. ' + error.message)
        })
      return () => {
        live = false
      }
    }, [revision])
    const change = (patch) => {
      setDraft((prev) => ({ ...prev, ...patch }))
      setDirty(true)
    }
    const button = (label, fn, disabled = false) =>
      h(
        'button',
        {
          type: 'button',
          className: 'btn btn-outline-secondary btn-sm',
          onClick: fn,
          disabled,
        },
        label,
      )
    const check = (label, checked, fn, disabled = false) =>
      h(
        'label',
        { className: 'svc-check' },
        h('input', {
          type: 'checkbox',
          checked: !!checked,
          disabled,
          onChange: (e) => fn(e.target.checked),
        }),
        label,
      )
    const field = (key, label) =>
      h(
        'label',
        { className: 'svc-field', key },
        label,
        h('input', {
          className: 'form-control',
          value: draft[key] || '',
          onChange: (e) => change({ [key]: e.target.value }),
        }),
      )
    function multiline(key,title,rows=6) {
      return h('label',{style:{width:'100%',marginTop:12}},title,h('textarea',{
        className:'form-control',rows,value:draft[key]??data?.overview?.voiceSettings?.[key]??'',
        onChange:e=>change({[key]:e.target.value})}))
    }
    async function submit() {
      if(draft.wakePhrases!=null){
        const wake=draft.wakePhrases.split('\n').map(s=>s.trim()).filter(Boolean)
        if(!wake.length||wake.length>30||wake.some(s=>!/^[a-z][a-z ']{1,59}$/i.test(s))){
          setMessage('Enter 1 to 30 wake phrases, using letters and spaces.');return
        }
      }
      if (JSON.stringify(configuration) !== JSON.stringify(baseline.current)) {
        setMessage('Settings changed elsewhere. Reload before saving.')
        return
      }
      setBusy(true)
      try {
        await save(draft)
        setDirty(false)
        baseline.current = draft
        setMessage('Submitted to Signal K.')
      } catch (error) {
        setMessage('Save failed. ' + error.message)
      } finally {
        setBusy(false)
      }
    }
    function group(title, key, items) {
      const devices = key !== 'actions'
      const enabled = (item) =>
        devices ? item.enabled : draft.actions?.[item.slug] !== false
      const visible = items.filter((i) =>
        (i.name + ' ' + i.slug)
          .toLowerCase()
          .includes(filter.trim().toLowerCase()),
      )
      function update(list, on, dimOnly = false) {
        if (!devices) {
          const actions = { ...draft.actions }
          for (const i of list) actions[i.slug] = on
          change({ actions })
          return
        }
        const edits = new Map()
        for (const i of list) {
          if (on && !i.available) continue
          const next = { slug: i.slug, enabled: dimOnly ? i.enabled : on }
          if (key === 'modes') next.name = i.name
          else next.dim = dimOnly ? on : on && i.enabled && i.dim
          edits.set(i.slug, next)
        }
        change({
          [key]: [
            ...(draft[key] || []).filter((i) => !edits.has(i.slug)),
            ...edits.values(),
          ],
        })
      }
      return h(
        'details',
        { key: title, open: filter ? true : undefined },
        h(
          'summary',
          null,
          title +
            ' · ' +
            items.filter(enabled).length +
            ' of ' +
            items.length +
            ' enabled',
        ),
        h(
          'div',
          { className: 'svc-bar' },
          button('Check all shown', () => update(visible, true)),
          button('Clear shown', () => update(visible, false)),
        ),
        h(
          'div',
          { className: 'svc-scroll' },
          visible.length
            ? visible.map((i) =>
                h(
                  'div',
                  { key: i.slug, className: 'svc-row' },
                  h(
                    'div',
                    null,
                    h('b', null, i.name),
                    h(
                      'small',
                      null,
                      i.slug + (i.available === false ? ' · Unavailable' : ''),
                    ),
                  ),
                  check(
                    key === 'circuits'
                      ? 'On/off'
                      : key === 'modes'
                        ? 'Activate'
                        : 'Allow',
                    enabled(i),
                    (on) => update([i], on),
                    devices && !i.available && !enabled(i),
                  ),
                  key === 'circuits' && i.dimmable
                    ? check(
                        'Dim',
                        i.enabled && i.dim,
                        (on) => update([i], on, true),
                        !i.enabled || !i.available,
                      )
                    : null,
                ),
              )
            : 'No matching actions',
        ),
      )
    }
    const sections = []
    if (data) {
      const { discover, musicActions } = window.signalkVoiceDiscovery
      const devices = discover(data.overview.devices, data.catalog, draft)
      for (const kind of ['circuit', 'mode']) {
        const key = kind + 's'
        const items = devices
          .filter((i) => i.kind === kind)
          .map((i) => {
            const matches = (draft[key] || []).filter(
              (entry) => entry.slug === i.slug,
            )
            return {
              ...i,
              enabled: matches.length === 1 && matches[0].enabled === true,
              dim: matches[0]?.dim === true,
            }
          })
        sections.push(group('CZone ' + key, key, items))
      }
      sections.push(
        group(
          'Music Assistant',
          'actions',
          Object.entries(musicActions).map(([slug, name]) => ({ slug, name })),
        ),
      )
      sections.push(
        group(
          'Navigation and instruments',
          'actions',
          data.overview.instruments.map((i) => ({ ...i, slug: i.id })),
        ),
      )
    }
    return h(
      'fieldset',
      { className: 'svc-panel', disabled: busy },
      h(
        'style',
        null,
        `
        .svc-panel{padding:12px 0;min-width:0}
        .svc-panel .svc-ai{padding:14px 18px;border:1px solid #8998a866;border-left:4px solid #16847c;border-radius:8px;margin:14px 0}
        .svc-panel .svc-ai .svc-bar:first-child{justify-content:space-between;margin-top:0}
        .svc-panel .svc-ai small{line-height:1.5}
        .svc-panel .svc-ai select{max-width:100%;margin:6px 0}
        .svc-panel .svc-check input{flex-shrink:0}

        .svc-panel details>summary{padding:4px}
        .svc-panel details[open]>summary{margin-bottom:12px}
        .svc-panel .svc-bar,.svc-panel .svc-check{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 0}
        .svc-panel .svc-check{flex-wrap:nowrap}
        .svc-panel .svc-check input{width:20px;height:20px;margin:0}
        .svc-panel details{padding:12px;border:1px solid #8998a866;border-radius:8px;margin:10px 0}
        .svc-panel summary{cursor:pointer;font-weight:600}
        .svc-panel .svc-scroll{max-height:42vh;overflow:auto;scrollbar-gutter:stable;padding-right:14px}
        .svc-panel .svc-row{display:grid;grid-template-columns:minmax(0,1fr) 110px 80px;align-items:center;gap:12px;padding:9px;border-bottom:1px solid #8998a844;overflow-wrap:anywhere}
        .svc-panel small,.svc-panel .svc-field{display:block;margin:4px 0}
        .svc-panel .svc-bar input{flex:1 1 150px;min-width:0}
        @media(max-width:700px){.svc-panel .svc-row{grid-template-columns:1fr 1fr}.svc-panel .svc-row>div{grid-column:1/-1}}
      `,
      ),
      h('div',{className:'svc-bar'},
        h('a',{href:root+'ui/index.html',target:'_blank',rel:'noopener'},'Open command console'),
        h('small',null,'History and dictionary',data?' · '+data.overview.pending+' pending at last refresh':'')),
      h('section',{className:'svc-ai','aria-label':'AI assistance'},
        h('div',{className:'svc-bar'},h('strong',null,'AI assistance · Groq'),
          h('small',{role:'status'},!data?'Checking API key…':data.overview.aiKeyReady?'API key detected':'GROQ_API_KEY missing')),
        h('label',{className:'svc-field'},'Handling',
          h('select',{className:'form-control',value:draft.aiMode||'off',onChange:e=>change({aiMode:e.target.value})},
            h('option',{value:'off'},'Off'),
            h('option',{value:'review'},'Suggest for review'),
            h('option',{value:'answer'},'Answer high-scoring questions'))),
        draft.aiMode==='answer'&&h('label',{className:'svc-bar'},'Minimum answer score',
          h('input',{type:'range',min:80,max:100,value:draft.aiThreshold??95,onChange:e=>change({aiThreshold:Number(e.target.value)})}),
          (draft.aiThreshold??95)+'/100'),
        draft.aiMode==='answer'&&check('Automatically approve high-scoring readings and add phrases to Vosk',draft.autoLearn,v=>change({autoLearn:v})),
        h('small',null,'Handling sends eligible unmatched questions as text. Preview stays local. Sensor values stay on board.'),
        h('label',{className:'svc-field'},'Command audio · Whisper',
          h('select',{className:'form-control',value:draft.audioMode||'local',onChange:e=>change({audioMode:e.target.value})},
            h('option',{value:'local'},'Local only'),
            h('option',{value:'fallback'},'Send unmatched clips to Groq'),
            h('option',{value:'compare'},'Compare every clip with Groq'),
            h('option',{value:'preferred'},'Prefer Groq for matching readings'))),
        h('small',null,'Audio requires the tablet upload option. Cloud modes send clips to Groq independently of text handling. Conflicting commands are blocked.'),
        h('label',{className:'svc-field'},'Terminology sent with text questions (no secrets)',
          h('textarea',{className:'form-control',rows:2,maxLength:500,value:draft.aiContext||'',onChange:e=>change({aiContext:e.target.value})})),
        check('Collect translation suggestions',draft.learning!==false,v=>change({learning:v})),
        draft.aiMode && draft.aiMode!=='off' && (draft.learning===false||data&&!data.overview.aiKeyReady) &&
          h('strong',{role:'alert'},draft.learning===false?'Enable suggestion collection to use AI.':'Set GROQ_API_KEY in the Signal K service environment to use AI.'),
        h('small',null,'Scores are estimates. Review suggestions scoring 80 or higher in the command console under Dictionary.'),
        h('small',null,'Save configuration below to apply changes.')),
      h('details',null,h('summary',null,'Speech and reminders'),
      check('Speak answers via Boat Assistant', draft.speak, (v) =>
        change({ speak: v }),
      ),
        check('Speak approval reminders (five minute cooldown)',draft.learningReminders!==false,v=>change({learningReminders:v})),
        multiline('reminderLines','Approval reminders · use {command} for the proposed meaning',3),
        h('label',null,'Attitude ',h('select',{value:draft.attitude??5,onChange:e=>change({attitude:Number(e.target.value)})},
          ...['0 Silent','1 Polite','2 Mild','3 Cheeky','4 Salty','5 Full Pirate'].map((n,i)=>h('option',{key:i,value:i},n)))),
        multiline('pirateLines','Recognition failure replies • one per line, up to 220 characters',9)),
      h('details',null,h('summary',null,'Wake phrases and vocabulary'),
        multiline('wakePhrases','Wake phrases • one per line, use the spelling Vosk hears'),
        h('p',null,'Recognition phrases · one per line. Spell out numbers and initials. Adding phrases does not create new commands.'),
        h('textarea',{className:'form-control',rows:9,value:draft.voicePhrases??data?.overview?.voiceDefaults??'',onChange:e=>change({voicePhrases:e.target.value})})),

      h('details',null,h('summary',null,'Music and playback'),
      check('Enable music transport', draft.music, (v) => change({ music: v })),
      check('Enable volume control', draft.volume, (v) =>
        change({ volume: v }),
      ),
      check('Enable Fusion speaker zones (requires Fusion Control writes)',draft.fusionZones,v=>change({fusionZones:v})),
      draft.fusionZones&&field('fusionInstance','Fusion Control device ID (default helm)'),
      draft.fusionZones&&h('p',null,'Cockpit, salon, bow and tower use native levels 0–24, subject to zone limits. Up or down moves one level.'),
      check('Allow play requests to replace the current queue',draft.musicSearch,v=>change({musicSearch:v})),
      check('Allow Spotify searches, including fallback when local search misses',draft.spotifySearch,v=>change({spotifySearch:v})),
      field('queue', 'Music Assistant queue ID'),
      field('player', 'Volume player ID (optional)'),
        multiline('genres','Music genres and moods · one per line')),
      h('details',null,h('summary',null,'AIS reports'),
        h('p',null,'Closest vessel uses positions up to 3 minutes old. Named lookups can use any valid position still held by Signal K.'),
        check('Limit named lookups to the last 3 hours',draft.aisThreeHours,v=>change({aisThreeHours:v})),
        h('label',null,'Startup warning ',h('select',{value:draft.aisStartupMinutes??5,onChange:e=>change({aisStartupMinutes:Number(e.target.value)})},
          ...[0,1,3,5,10,15].map(n=>h('option',{value:n,key:n},n?n+' min':'Off'))))),
      h('details',null,h('summary',null,'Weather and instrument paths'),
      check('Allow on-demand Boat Weather briefing (local weather.py)',draft.weather,v=>change({weather:v})),
      field('consumptionWattsPath', 'Total consumption path (watts)'),
      field('freezerPath','Freezer temperature path in kelvin (default environment.inside.freezer.temperature)'),
      field('todayKwhPath', 'Solar energy today path (kWh)')),
      h('details',null,h('summary',null,'Legacy clients'),
      check(
        'Accept legacy Boaty PUTs (disable the matching Node-RED handler first)',
        draft.legacy,
        (v) => change({ legacy: v }),
      )),
      h('h5', { className: 'mt-3' }, 'Voice permissions'),
      h(
        'p',
        null,
        'Permissions apply to all authorised voice clients. Modes may change several circuits. Enable dimming individually.',
      ),
      h(
        'div',
        { className: 'svc-bar' },
        h('input', {
          type: 'search',
          className: 'form-control',
          placeholder: 'Filter actions',
          value: filter,
          onChange: (e) => setFilter(e.target.value),
        }),
        button('Refresh actions', () => reload(revision + 1)),
      ),
      ...sections,
      h('div', { role: 'status' }, message),
      h(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary mt-2',
          disabled: busy,
          onClick: submit,
        },
        'Save configuration',
      ),
    )
  }
  return {
    init: () => Promise.resolve(),
    get: async (request) => {
      if (request !== './PluginConfigurationPanel')
        throw Error('Unknown module ' + request)
      return () => ({ default: PluginConfigurationPanel })
    },
  }
})()
