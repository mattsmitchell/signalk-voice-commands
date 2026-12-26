'use strict'
const audio=require('./audio')
const assist=require('./assist')
const learning=require('./dictionary')
const { questions, suggest } = require('./questions')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const done = (statusCode, message) => ({
  state: 'COMPLETED',
  statusCode,
  message,
})
const { normalize, interpret, equipment } = require('./interpret')
const { spellSpeechAcronyms } = require('./equipment-names')
const { permission, musicBody } = require('./controls')
// Read-only stereo queries; never resolve these into transport actions.
function musicQuestion(text) {
  text = text.replace(/^what[’ ]s /, "what's ").replace(/^(?:what (?:music|song|track) is|what is|what's|whats) playing$/, 'what is playing')
    .replace(/^(?:what (?:music|song|track) is|what is|what's|whats) (?:playing )?on (?:the )?(?:stereo|fusion|radio)$/, 'what is playing')
    .replace(/^who(?: is|'s) playing$/, 'who sings this song')
  const match = text.replace(/\bhis\b/g, 'is').match(
    /^(what song is playing|what(?:'s| is) playing|what(?:'s| is) this song called|who sings this song|what artist is this|what album is this|what is the music volume|is music playing)(?: on (.+))?$/
  )
  if (!match) return null
  const phrase = match[1]
  return { kind: 'music-reading', playerName: match[2] || '',
    field: phrase.startsWith('who') || phrase.includes('artist') ? 'artist'
      : phrase.includes('album') ? 'album' : phrase.includes('volume') ? 'volume'
      : phrase === 'is music playing' ? 'state' : 'track',
    answer: 'Looking up Music Assistant.' }
}
async function musicReading(row, options) {
  const token = process.env.MA_TOKEN?.trim()
  if (!token) return 'Music Assistant token is not configured.'
  try {
    const response = await fetch('http://127.0.0.1:8095/api', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'players/all', message_id: randomUUID() }),
    })
    if (!response.ok) throw Error('Music Assistant HTTP error')
    const data = await response.json()
    const players = Array.isArray(data) ? data : data.result
    if (!Array.isArray(players)) throw Error('Invalid player response')
    const name = row.playerName || options.musicPlayerName?.trim()
    const matches = name
      ? players.filter(p => [p.name, p.display_name].some(n => typeof n === 'string' && n.toLowerCase() === name.toLowerCase()))
      : players.filter(p => p.available && (p.playback_state || p.state) === 'playing')
    if (matches.length > 1) return 'Which music player? ' + matches.map(p => p.name).join(', ') + '?'
    if (!matches.length) return name ? 'Music player ' + name + ' was not found.' : 'No music player is currently playing.'
    const p = matches[0]
    if (!p.available) return p.name + ' is unavailable.'
    const state = p.playback_state || p.state
    if (row.field === 'volume') return Number.isFinite(p.volume_level) ? 'The volume on ' + p.name + ' is ' + p.volume_level + ' percent.' : 'Music volume is unavailable.'
    if (row.field === 'state') return state === 'playing' ? 'Music is playing on ' + p.name + '.' : state === 'paused' ? 'Music is paused on ' + p.name + '.' : 'Music is not playing on ' + p.name + '.'
    if (state !== 'playing' && state !== 'paused') return 'Nothing is currently playing on ' + p.name + '.'
    const media = p.current_media || {}
    const title = media.title, artist = media.artist
    if (row.field === 'artist') return artist ? artist + '.' : 'The artist is unavailable.'
    if (row.field === 'album') return media.album ? media.album + '.' : 'The album is unavailable.'
    if (!title) return 'Track information is unavailable on ' + p.name + '.'
    return title + (artist ? ' by ' + artist : '') + (state === 'paused' ? ' is paused.' : '.')
  } catch {
    return 'I cannot reach Music Assistant right now.'
  }
}
const features = require('./bosun')
const isMusic = (row) => row.kind === 'selection' || row.kind === 'skip' || row.kind === 'music'
const isCzoneAction = (row) =>
  row.kind === 'switch' || row.kind === 'mode-action'
const isAction = (row) => isMusic(row) || isCzoneAction(row)
const missingCircuit = (text) =>
  /^(?:dim|set|turn on) to /.test(normalize(text))
    ? 'Name the circuit, for example: dim the salon lights to 50 percent.'
    : ''
const readings = require('./readings')
const vocabulary = require('./vocabulary')
const schema = {
  type: 'object',
  properties: {
    audioMode:{type:'string',enum:['local','fallback','compare','preferred'],default:'local',title:'Command audio'},
    autoLearn:{type:'boolean',default:false,title:'Automatically learn high scoring readings'},
    aiContext:{type:'string',maxLength:500,title:'Groq terminology'},
    aiMode:{type:'string',enum:['off','review','answer'],default:'off',title:'Groq interpretation'},
    aiThreshold:{type:'integer',minimum:80,maximum:100,default:95,title:'Minimum score for spoken answers'},
    learning:{type:'boolean',default:true,title:'Collect translation suggestions'},
    learningReminders:{type:'boolean',default:true,title:'Speak approval reminders'},
    reminderLines:{type:'string',title:'Approval reminders'},
    wakePhrases:{type:'string',title:'Wake phrases'},
    genres:{type:'string',title:'Music genres'},
    musicSearch:{type:'boolean',default:false,title:'Start playlists and artists'},
    spotifySearch:{type:'boolean',default:false,title:'Search Spotify'},
    weather:{type:'boolean',default:false,title:'Use local Boat Weather preview'},
    attitude:{type:'integer',minimum:0,maximum:5,default:5},
    pirateLines:{type:'string',title:'Recognition failure replies'},
    aisThreeHours:{type:'boolean',default:false,title:'Limit named AIS lookups to three hours'},
    aisStartupMinutes:{type:'integer',minimum:0,maximum:15,default:5},
    freezerPath: {type:'string', title:'Freezer temperature path (kelvin)'},
    voicePhrases: {type:'string',title:'Marine phrases, one per line'},
    spokenNames: {type:'array',items:{type:'object',properties:{name:{type:'string'},terms:{type:'string'}},required:['name','terms']}},
    consumptionWattsPath: {
      description: '[Open Voice Permissions](/plugins/signalk-voice-commands/ui/permissions.html) · [Command console](/plugins/signalk-voice-commands/ui/index.html)',
      type: 'string',
      title: 'Optional total consumption path in watts (vessel-relative)',
    },
    todayKwhPath: {
      type: 'string',
      title:
        'Optional solar energy generated today path in kWh (vessel-relative)',
    },
    speak: {
      type: 'boolean',
      default: false,
      title: 'Speak answers via local Boat Assistant (8770)',
    },
    legacy: {
      type: 'boolean',
      default: false,
      title:
        'Accept Boaty 0.1.1 PUTs (disable matching Node-RED handler first)',
    },
    music: {
      type: 'boolean',
      default: false,
      title:
        'Allow music transport controls for all permitted PUT clients (requires MA_TOKEN and queue)',
    },
    musicPlayerName: {
      type: 'string',
      default: '',
      title: 'Default Music Assistant player name for music questions',
    },
    fusionZones:{type:'boolean',default:false,title:'Enable Fusion speaker zones'},
    fusionInstance:{type:'string',default:'helm',title:'Fusion Control device ID'},
    volume: {
      type: 'boolean',
      default: false,
      title: 'Allow voice volume changes',
    },
    player: {
      type: 'string',
      default: '',
      title: 'Music Assistant player ID for volume (defaults to queue ID)',
    },
    actions: { type: 'object', additionalProperties: { type: 'boolean' } },
    circuits: {
      type: 'array',
      title: 'Circuits allowed for voice control (manage in Voice permissions)',
      items: {
        type: 'object',
        required: ['slug', 'enabled'],
        properties: {
          slug: {
            type: 'string',
            pattern: '^[a-zA-Z0-9_]+$',
            title: 'Circuit slug',
          },
          enabled: {
            type: 'boolean',
            default: false,
            title: 'Allow on and off',
          },
          dim: { type: 'boolean', default: false, title: 'Also allow dimming' },
        },
      },
    },
    modes: {
      type: 'array',
      title: 'Modes allowed for voice activation',
      items: {
        type: 'object',
        required: ['slug', 'enabled'],
        properties: {
          slug: { type: 'string', title: 'Mode slug' },
          name: { type: 'string', title: 'Mode name' },
          enabled: {
            type: 'boolean',
            default: false,
            title: 'Allow voice activation',
          },
        },
      },
    },
    queue: { type: 'string', title: 'Music Assistant queue ID', default: '' },
    aliases: {
      type: 'array',
      title: 'Exact phrase aliases',
      items: {
        type: 'object',
        required: ['phrase', 'command'],
        properties: {
          phrase: { type: 'string', minLength: 1, title: 'Spoken phrase' },
          command: { type: 'string', minLength: 1, title: 'Command' },
        },
      },
    },
  },
}
module.exports = (app) => {
  let rows = [],
    file,
    options = {},
    active = false,
    busy = false,
    last = 0,
    epoch = 0
  const plugin = {
    id: 'signalk-voice-commands',
    name: 'Voice Commands',
    description: 'Spoken questions and optional next-track control',
    schema,
    uiSchema: {
    consumptionWattsPath: { 'ui:enableMarkdownInDescription': true },
      circuits: { 'ui:classNames': 'd-none' },
      modes: { 'ui:classNames': 'd-none' },
      actions: { 'ui:classNames': 'd-none' },
    },
  }
  function save() {
    fs.writeFileSync(file + '.tmp', JSON.stringify(rows), {
      mode: 0o600,
      flush: true,
    })
    fs.renameSync(file + '.tmp', file)
  }
  const musicStatus = () =>
    !options.music
      ? 'off'
      : !options.queue?.trim()
        ? 'missing queue ID'
        : !process.env.MA_TOKEN?.trim()
          ? 'missing MA_TOKEN'
          : 'ready'
  const canSkip = () => musicStatus() === 'ready'
  let bosun=features.create()
  let dictionary, reminderAt=0
  const reminderLines='New phrase for {command}. Approve it in voice settings.\nI think you mean {command}. Awaiting approval, Captain.'
  const parse = (text) =>
    features.intent(normalize(text)) ||
    readings.reading(app,normalize(text),options) ||
    musicQuestion(normalize(text)) ||
    (/^(?:is|his|are|check|what is the status of) /.test(normalize(text)) &&
      !(options.aliases||[]).some(a=>normalize(a.phrase)===normalize(text)) &&
      vocabulary.status(normalize(text),equipment(app),options)) ||
    interpret(app, text, options.aliases || [], options.modes || [], options)
  function utterance(input){
    const text=normalize(input)
    const entry=dictionary?.lookup(text)
    const subject=text.replace(/^(?:what is|what['’]?s|tell me) (?:the |our )?(?:current )?/,'')
    if(!entry && subject!==text && dictionary?.lookup(subject)?.id?.startsWith('phrase:'))
      return utterance(subject)
    if(!entry)return parse(text)
    if(!learning.active(entry))return null
    const result=parse(entry.legacy?text:entry.command)
    if(!result)return null
    if(entry.binding && entry.binding!==JSON.stringify([result.kind,result.slug,result.op,result.value,result.query]))return null
    return {...result,dictionaryId:entry.id}
  }
  function learn(text,correction,ai){
    try{return dictionary.observe(text,correction,ai)}
    catch{app.error('Unable to save learning suggestion')}
  }
  function reminder(entry){
    if(!entry||!options.speak||options.learningReminders===false||busy||Date.now()<reminderAt)return ''
    reminderAt=Date.now()+300000
    const lines=String(options.reminderLines||reminderLines).split('\n').filter(l=>l.trim()&&l.length<=200)
    const line=lines[Math.floor(Math.random()*lines.length)]||reminderLines.split('\n')[0]
    return line.replaceAll('{command}',()=>entry.command)
  }
  async function dispatch(row, generation) {
    if(row.kind==='music'&&row.slug){
      return require('./fusion-zones').send(app,row,options,()=>active&&generation===epoch&&
        options.music===true&&!permission(row,options))
    }
    if (isCzoneAction(row)) {
      if (!active || generation !== epoch || permission(row, options))
        return 'Switch disabled'
      const mode = row.kind === 'mode-action'
      const target = mode
        ? 'electrical.czone.mode.active'
        : 'electrical.czone.' + row.slug + '.switch.' + row.field
      const reply = await app.putSelfPath(
        target,
        mode ? row.slug : row.value,
        undefined,
        'signalk-czone',
      )
      if (reply?.state === 'COMPLETED' && reply.statusCode === 200)
        return 'Request accepted'
      return String(reply?.message || 'Switch outcome unconfirmed').slice(
        0,
        200,
      )
    }
    const base = 'http://127.0.0.1:8770'
    const status = await fetch(base + '/status', {
      signal: AbortSignal.timeout(3000),
      redirect: 'error',
    })
    if (
      !status.ok ||
      (await status.json()).busy !== false ||
      !active ||
      generation !== epoch
    )
      return 'Skipped: busy or unavailable'
    if(row.kind==='selection'){
      let outcome
      try { outcome=await bosun.play(row,options,()=>active&&generation===epoch&&options.musicSearch&&(!row.spotify||options.spotifySearch)&&canSkip()&&!permission(row,options)) }
      catch (err) {
        const playback=row.playbackMs!==undefined
        const timeout=['TimeoutError','AbortError'].includes(err.name)
        // Keep response bodies, credentials and remote URLs out of history.
        row.musicError=timeout?'Timeout':/^Music Assistant (HTTP [0-9]{3}|error)$/.test(err.message)
          ?err.message:err.cause?.code?.match(/^E[A-Z_]+$/)?.[0] || err.name
        if(playback && !/^Music Assistant HTTP 4[0-9]{2}$/.test(row.musicError))
          return timeout?'Playback confirmation timed out, no retry':'Playback unconfirmed, no retry'
        outcome=playback?'Music Assistant rejected playback.':'Music search failed.'
      }
      if(outcome==='Playback unconfirmed'||outcome==='Cancelled')return outcome
      if(outcome!=='Request accepted' && options.speak && active && generation===epoch) {
        const announcementStart=Date.now()
        try { await dispatch({kind:'notice',answer:outcome},generation) } catch {}
        finally { row.announcementMs=Date.now()-announcementStart }
      }
      return outcome
    }
    const music = isMusic(row)
    const headers = { 'Content-Type': 'application/json' }
    if (music) headers.Authorization = 'Bearer ' + process.env.MA_TOKEN.trim()
    // AIS routinely supplies uppercase proper names. Keep raw spelling in history.
    const speech = row.aisName ? row.answer.replace(row.aisName, name =>
      name.replace(/\p{Lu}{2,}/gu, word => word[0]+word.slice(1).toLowerCase())) : row.answer
    const spokenText=['reading','solar','summary'].includes(row.kind)?require('./speech-numbers').speechNumbers(speech):speech
    const body = music ? musicBody(row, options) : { source: 'voice', text: spellSpeechAcronyms(spokenText+(row.approvalReminder?' '+row.approvalReminder:'')) }
    const result = await fetch(
      music ? 'http://127.0.0.1:8095/api' : base + '/say',
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(music ? 6000 : row.kind==='forecast'?300000:90000),
        redirect: 'error',
      },
    )
    if (!result.ok) return 'Unconfirmed HTTP ' + result.status
    const data = await result.json()
    if (music)
      return data === null || data === true || data?.success === true
        ? 'Request accepted'
        : 'Unconfirmed'
    if (Number.isFinite(data?.tts_seconds))
      row.ttsMs = Math.round(data.tts_seconds * 1000)
    return data?.status === 'ok' ? 'Confirmed' : 'Unconfirmed'
  }
  function grammarRoom(text){
    const pack=vocabulary.pack(equipment(app),{...options,dictionaryPhrases:[...options.dictionaryPhrases,text]})
    return !pack.error&&pack.phrases.includes(text)
  }
  function learnKnownReading(row){
    const text=row.text
    if(row.recording?.winner!=='Whisper'||!options.autoLearn||options.learning===false||
      options.aiMode!=='answer'||dictionary.lookup(text)||!assist.eligible(text)||
      !['reading','solar'].includes(row.kind)||row.instrument==='navigation.aisTargets'||
      (!row.instrument&&!row.instruments&&row.kind!=='solar'))return
    const pack=vocabulary.pack(equipment(app),options)
    if(pack.error||pack.phrases.includes(text)||!grammarRoom(text))return
    const proposal=learn(text,text,{approve:true,feed:true,category:'Whisper readings',
      binding:JSON.stringify([row.kind,row.slug,row.op,row.value,row.query])})
    if(proposal?.enabled){
      options=dictionary.options()
      row.dictionaryId=proposal.id
      row.autoLearned=true
      try{save()}catch{app.error('Unable to record vocabulary addition')}
    }
  }
  let nextAI=0
  function askAI(text,id,callback){
    const gen=epoch,started=Date.now()
    const row=rows[0]
    if(row.id!==id)return done(503,'History unavailable')
    row.lookupPending=true
    row.delivery='Looking up question'
    nextAI=started+10000
    const current=()=>active&&epoch===gen&&rows.includes(row)
    async function resolve(){
      const ai=await assist.classify(text,options.aiContext)
      if(!current())return done(503,'Request interrupted')
      row.ai={...ai,ms:Date.now()-started}
      delete row.lookupPending
      row.delivery='Rejected 422'
      if(!ai.label||ai.score<80||dictionary.lookup(text)||utterance(text))return done(422,row.answer)
      const reading=utterance(ai.label)
      if(!reading||!['reading','solar'].includes(reading.kind)||permission(reading,options)||
        (ai.label==='battery status'&&options.actions?.['electrical.batteries.0.current']===false))
        return done(422,row.answer)
      const min=Number.isInteger(options.aiThreshold)&&options.aiThreshold>=80?options.aiThreshold:95
      const answer=options.aiMode==='answer'&&ai.score>=min
      const target=parse(ai.label)
      const approve=answer&&options.autoLearn===true&&(!row.recording||row.recording.winner==='Whisper'||row.recording.winner==='Agreement')&&target&&['reading','solar'].includes(target.kind)&&
        !permission(target,options)&&audio.signature(target)===audio.signature(reading)&&!parse(text)
      const feed=approve&&grammarRoom(text)
      const proposal=learn(text,ai.label,{score:ai.score,approve,feed,
        binding:approve?JSON.stringify([target.kind,target.slug,target.op,target.value,target.query]):null})
      if(proposal?.enabled){
        options=dictionary.options()
        row.autoLearned=true
        row.dictionaryId=proposal.id
      }else if(proposal)row.learningSuggestion=text
      else if(!answer)return done(422,row.answer)
      row.answer=answer?'Assuming you mean '+ai.label+'. '+reading.answer:
        'Awaiting approval in Voice settings: '+ai.label
      if(answer){row.kind='reading';row.code=200;row.delivery='Off'}
      const line=answer?row.answer:reminder(proposal)
      if(line&&options.speak){
        if(busy||Date.now()-last<2500)row.delivery='Skipped: busy'
        else{
          busy=true
          last=Date.now()
          row.delivery='Pending'
          dispatch({kind:'notice',answer:line},gen).catch(()=>'Unconfirmed').then(status=>{
            if(epoch===gen)busy=false
            if(current()){
              row.delivery=status
              try{save()}catch{app.error('AI delivery history unavailable')}
            }
          })
        }
      }
      return done(row.code,row.answer)
    }
    resolve().catch(()=>done(503,'Interpretation unavailable')).then(reply=>{
      if(current()){
        delete row.lookupPending
        try{save()}catch{app.error('AI history unavailable')}
      }
      callback?.(reply)
    }).catch(()=>app.error('Unable to finish interpretation'))
    return {state:'PENDING',statusCode:202}
  }
  const pendingAudio=new Set()
  let uploading=0
  async function acceptAudio(req,res){
    const reply=result=>res.status(result.statusCode).json(result)
    if(!active||uploading>=3)return reply(done(503,'Unavailable'))
    uploading++
    let held
    const gen=epoch
    try{
      const {wav,info,value}=await audio.unpack(req)
      const id=value.id
      if(!active||gen!==epoch)return reply(done(503,'Stopped'))
      if(pendingAudio.has(id)||rows.some(r=>r.id===id))return reply(done(409,'ID already used'))
      held=id
      pendingAudio.add(id)
      const text=info.vosk
      let local=text.includes('[unk]')?null:utterance(text)
      const mode=options.audioMode||'local'
      const snapshot=options
      info.mode=mode
      info.winner='Vosk'
      if(mode==='compare'||mode==='preferred'||(mode==='fallback'&&!local)){
        Object.assign(info,await audio.transcribe(wav,options))
        if(!active||gen!==epoch)return reply(done(503,'Stopped'))
        if(snapshot!==options)return reply(done(409,'Settings changed. Please repeat.'))
        local=text.includes('[unk]')?null:utterance(text)
        const other=info.whisper&&utterance(info.whisper)
        const usable=other&&['reading','solar','summary'].includes(other.kind)
        const left=local?.aisStats,right=other?.aisStats
        if(left&&right&&left.query===right.query&&left.query!=='closest'&&
          !local.dictionaryId&&!other.dictionaryId&&
          ((left.matches===1&&right.matches===0)||(right.matches===1&&left.matches===0))){
          // A missing target is not a competing interpretation. Never persist
          // an alias between the transcripts, since contacts change over time.
          if(right.matches===1)value.text=info.whisper
          info.winner=right.matches===1?'Whisper':'Vosk'
          info.aisMatch=(right.matches===1?right:left).mmsi
        }else if(features.comparable(local,other)){
          info.alternative=other.query
          if(other.credit)info.trackAlternative={title:other.title,credit:other.credit}
          info.winner='Checking music catalogue'
        }else if(local&&other&&(audio.signature(local)!==audio.signature(other)||(!isAction(local)&&local.answer!==other.answer&&(!local.instrument&&!local.instruments&&local.kind!=='solar')))){
          info.conflict=true
        }else if(!local&&other&&isAction(other)){
          info.conflict=true
        }else if((!local||mode==='preferred'&&usable)&&info.whisper&&
          (usable||!other&&assist.eligible(info.whisper))&&!dictionary.lookup(text)&&!missingCircuit(text)){
          value.text=info.whisper
          info.winner='Whisper'
        }else if(local&&other)info.winner='Agreement'
        else if(local&&isAction(local)&&info.whisper&&!other)info.conflict=true
      }
      if(info.conflict)info.winner='Conflict'
      if(value.text.includes('[unk]'))value.text='boaty recognition failure'
      const result=await new Promise(resolve=>{
        const timer=setTimeout(()=>resolve(done(504,'Check history. Do not repeat.')),100000)
        const finish=result=>{clearTimeout(timer);resolve(result)}
        const initial=processCommand('vessels.self','voice.command',value,finish,info)
        if(initial.state!=='PENDING')finish(initial)
      })
      return reply(result)
    }catch{return reply(done(400,'Audio request failed. Check History before retrying.'))}
    finally{uploading--;if(held)pendingAudio.delete(held)}
  }
  function handle(ctx,route,value,callback){
    return processCommand(ctx,route,value,callback)
  }
  function processCommand(_ctx, route, value, callback, recording) {
    if (!active) return done(503, 'Stopped')
    const obj = typeof value === 'string' ? { text: value } : value
    const id = obj?.id ?? randomUUID(),
      device = obj?.deviceId ?? obj?.satellite ?? null
    if (
      typeof obj?.text !== 'string' ||
      obj.text.length > 180 ||
      typeof id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(id) ||
      (device !== null && (typeof device !== 'string' || device.length > 100))
    )
      return done(400, 'Invalid command')
    if(!recording&&pendingAudio.has(id))return done(409,'Audio transaction in progress')
    const text = normalize(obj.text),
      prior = rows.find((r) => r.id === id)
    if (prior) {
      if (prior.text !== text || prior.claimedDeviceId !== device)
        return done(409, 'ID already used')
      if (prior.lookupPending)
        return done(409, 'Lookup already in progress')
      if (prior.kind === 'rejected') return done(prior.code, prior.answer)
      if (isAction(prior))
        return done(
          prior.delivery === 'Request accepted' ? 200 : 409,
          prior.delivery,
        )
      return done(200, prior.answer)
    }
    const now = Date.now()
    if (obj.issuedAt !== undefined) {
      const age = now - Date.parse(obj.issuedAt)
      if (!(age >= -5000 && age <= 15000))
        return done(408, 'Expired or invalid timestamp')
    }
    const result = utterance(text)
    function reject(code, answer) {
      const previous = rows
      const row = {
        id,
        claimedDeviceId: device,
        recording,
        route,
        text,
        at: new Date(now).toISOString(),
        kind: 'rejected',
        answer,
        code,
        delivery: 'Rejected ' + code,
      }
      rows = [row, ...rows].slice(0, 256)
      try {
        save()
      } catch {
        rows = previous
        return done(503, 'History unavailable')
      }
      return done(code, answer)
    }
    if(recording?.winner==='Whisper'&&result&&isAction(result))return reject(422,'Whisper cannot authorise actions')
    if(recording?.conflict)return reject(422,'Different interpretations. Please repeat the command.')
    const train=options.learning!==false && route==='voice.command' && obj.id && obj.issuedAt &&
      device && device!=='web-console' && text && !text.includes('[unk]') && text!=='boaty recognition failure'
    if (!result){
      const pending=train && !missingCircuit(text) && !(recording?.winner==='Whisper'&&['review','answer'].includes(options.aiMode)&&assist.eligible(text)) && learn(text)
      const response=reject(422, pending?'Awaiting approval in Voice settings: '+pending.command:
        missingCircuit(text) || 'Unknown or ambiguous phrase')
      if(response.statusCode===422){
        if(!pending&&['review','answer'].includes(options.aiMode)&&options.learning!==false&&
          route==='voice.command'&&obj.id&&obj.issuedAt&&device&&process.env.GROQ_API_KEY?.trim()&&
          !dictionary.lookup(text)&&!missingCircuit(text)&&now>=nextAI&&assist.eligible(text))
          return askAI(text,id,callback)
        const notice=reminder(pending)
        if(notice)dispatch({kind:'notice',answer:notice},epoch).catch(()=>{})
      }
      return response
    }
    if(result.kind==='music'&&result.slug){
      if(!obj.id||!obj.issuedAt||route!=='voice.command')return reject(400,'Timed voice command required')
      if(options.music!==true)return reject(403,'Music control disabled')
    }
    if(result.kind==='selection'){
      if(!options.musicSearch || (result.spotify&&!options.spotifySearch))return reject(403,'Music search disabled')
      if(!obj.id||!obj.issuedAt||route!=='voice.command')return reject(400,'Timed voice command required')
    }
    if(result.kind==='forecast'&&!options.weather)return reject(403,'Enable Boat Weather in configuration')
    if(result.kind==='misheard'){
      if(!obj.id||!obj.issuedAt||route!=='voice.command')return reject(400,'Timed voice command required')
      const line=bosun.joke(options)
      if(!line)return reject(422,'Recognition failed')
      result.answer=line
    }
    if (isMusic(result) && !result.slug && !canSkip())
      return reject(403, 'Music control disabled or unconfigured')
    const denied = permission(result, options)
    if (denied) return reject(403, denied)
    if (
      isCzoneAction(result) &&
      (!obj.id || !obj.issuedAt || route !== 'voice.command')
    )
      return reject(
        400,
        'Send a timed transaction on voice.command for CZone control',
      )
    const action = isAction(result)
    const send = action || (options.speak && result.kind !== 'probe')
    if (send && (busy || now - last < 2500)) return done(429, 'Busy')
    const row = {
      id,
      claimedDeviceId: device,
      route,
      text,
      at: new Date(now).toISOString(),
      ...result,
      recording,
      delivery: send ? 'Pending' : 'Off',
    }
    const before = rows
    rows = [row, ...rows].slice(0, 256)
    try {
      save()
    } catch {
      rows = before
      return done(503, 'History unavailable')
    }
    learnKnownReading(row)
    dictionary.used(row.dictionaryId)
    // A correction can propose a reading. Never repeat or replay the second request.
    if(train && !action && !['probe','notice','misheard','clarification','test'].includes(result.kind)){
      const prev=before.find(p=>p.claimedDeviceId===device)
      const age=now-Date.parse(prev?.at)
      if(!prev?.lookupPending && prev?.code===422 && prev.route===route && age>=0 && age<=15000 &&
        learning.similar(prev.text,text) && !dictionary.lookup(prev.text)){
        const entry=learn(prev.text, dictionary.lookup(text)?.command||text)
        if(entry){
          row.learningSuggestion=entry.phrase
          const notice=reminder(entry)
          if(notice)row.approvalReminder=notice
        }
      }
    }
    if (result.kind === 'music-reading' || result.kind==='forecast') {
      row.lookupPending = true
      const gen = epoch
      if (send) { busy = true; last = now }
      const lookup=result.kind==='forecast'?features.forecast(result.forecastPeriod):musicReading(row, options)
      lookup.then(async answer => {
        row.answer = answer
        delete row.lookupPending
        row.delivery = send ? 'Pending' : 'Off'
        if (!active || gen !== epoch) {
          if (callback) callback(done(503, 'Plugin restarted'))
          return
        }
        try { save() } catch { app.error('Unable to save music reading') }
        if (callback) callback(done(200, answer))
        if (send) {
          try { row.delivery = await dispatch(row, gen) }
          catch { row.delivery = 'Uncertain, no retry' }
          finally { busy = false }
          if (active && gen === epoch) {
            try { save() } catch { app.error('Unable to save outcome') }
          }
        }
      }).catch(() => { if (gen === epoch && send) busy = false })
      return { state: 'PENDING', statusCode: 202 }
    }
    if (send) {
      busy = true
      last = now
      const gen = epoch
      dispatch(row, gen)
        .catch(() => 'Uncertain, no retry')
        .then((status) => {
          busy = false
          row.delivery = status
          row.elapsedMs = Date.now() - now
          if (active && gen === epoch)
            try {
              save()
            } catch {
              app.error('Unable to save outcome')
            }
          if (action && callback)
            callback(done(row.clarification ? 422 : status === 'Request accepted' ? 200 : 502, status))
        })
        .catch(() => app.error('Unable to finish request'))
    }
    return action
      ? { state: 'PENDING', statusCode: 202 }
      : done(200, result.answer)
  }
  plugin.start = (opts = {}) => {
    options = opts
    bosun=features.create()
    bosun.refresh(options)
    const dir = app.getDataDirPath()
    fs.mkdirSync(dir, { recursive: true })
    dictionary?.flush()
    dictionary=learning.open(dir,{...opts,onError:msg=>app.error(msg)})
    options=dictionary.options()
    file = path.join(dir, 'voice-history.json')
    rows = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []
    if (!Array.isArray(rows)) throw Error('Invalid history')
    for (const r of rows) {
      if (r.lookupPending) { delete r.lookupPending; r.answer = 'Lookup interrupted by restart.' }
      r.delivery ??= r.audio || 'Off'
      if (r.delivery === 'Pending') r.delivery = 'Uncertain after restart'
    }
    save()
    active = true
    app.registerActionHandler('vessels.self', 'voice.command', handle)
    if (opts.legacy)
      app.registerActionHandler(
        'vessels.self',
        'commands.voiceAssistant.command',
        handle,
      )
  }
  plugin.registerWithRouter = (router) => {
    for (const file of [
      'index.html',
      'voice.css',
      'voice.js',
      'dictionary.html',
      'dictionary.js',
      'permissions.html',
      'permissions.js',
      'actions.js',
    ])
      router.get('/ui/' + file, (_req, res) =>
        res.sendFile(path.join(__dirname, 'ui', file)),
      )
    // Device tokens that can submit commands can also download recognition phrases.
    // Older routers keep their normal security policy. Never open config or history.
    const download = typeof router.access === 'function'
      ? router.access('readwrite')
      : router
    if(typeof router.access==='function')download.post?.('/audio',acceptAudio)
    download.get('/vocabulary', (_req,res)=>{
      bosun.refresh(options)
      const names=readings.nearbyNames(app,options)
      const pack=vocabulary.pack(equipment(app),options,names,bosun.phrases(options))
      if(pack.error)return res.status(422).json(pack)
      return res.json(pack)
    })
    router.get('/dictionary',(_req,res)=>active?res.json({...dictionary.snapshot(),
      devices:vocabulary.catalogue(equipment(app),options).map(e=>e.name)}):res.status(503).json({error:'Plugin stopped'}))
    router.post?.('/dictionary',(req,res)=>{
      if(!active)return res.status(503).json({error:'Plugin stopped'})
      if(req.headers['x-voice-editor']!=='1'||!req.body||req.headers['sec-fetch-site']==='cross-site')
        return res.status(400).json({error:'Use the voice settings editor.'})
      try{
        dictionary.change(req.body,parse,opts=>{
          const pack=vocabulary.pack(equipment(app),opts)
          if(pack.error)throw Error(pack.error)
        })
        options=dictionary.options()
        res.json(dictionary.snapshot())
      }catch(e){res.status(400).json({error:e.code?'Dictionary could not be saved':e.message})}
    })
    router.get('/history', (_req, res) => res.json(rows))
    router.get('/overview', (_req, res) =>
      res.json({
        active,
        aiKeyReady:!!process.env.GROQ_API_KEY?.trim(),
        pending:dictionary?.pendingCount()||0,
        voiceSettings:{reminderLines,wakePhrases:vocabulary.wakeDefaults,genres:features.genres,pirateLines:features.jokes},
        vocabularyRows:vocabulary.catalogue(equipment(app),options),
        voiceDefaults:vocabulary.defaults.join('\n'),
        questions: questions.map(([key]) => key),
        version: require('./package.json').version,
        instruments: require('./interpret').instruments.concat(readings.instruments).map((item) => ({
          ...item,
          available: app.getSelfPath(item.detail)?.value != null,
        })),
        speak: !!options.speak,
        legacy: !!options.legacy,
        music: canSkip(),
        musicStatus: musicStatus(),
        devices: active ? equipment(app) : [],
        aliases: options.aliases || [],
        rows: rows.map((row) =>
          row.code === 422 ? { ...row, suggestion: dictionary?.lookup(row.text) ? undefined : suggest(row.text) } : row,
        ),
      }),
    )
    router.get('/preview', async (req, res) => {
      const s = req.query.text
      const result =
        active && typeof s === 'string' && s.length <= 180 ? utterance(s) : null
      if (!result)
        return res.json({
          answer:
            typeof s === 'string' && s.length <= 180
              ? missingCircuit(s) ||
                (suggest(normalize(s))
                  ? 'Did you mean ' + suggest(normalize(s)) + '?'
                  : '')
              : '',
        })
      if(result.kind==='forecast')return res.json({...result,answer:options.weather?'Preview only. Execute to fetch the latest briefing.':'Boat Weather disabled.'})
      if(result.kind==='selection'&&(!options.musicSearch||(result.spotify&&!options.spotifySearch)))return res.json({...result,answer:'Music search disabled.'})
      if (result.kind === 'music-reading')
        return res.json({ ...result, answer: await musicReading(result, options) })
      const disabled =
        permission(result, options) ||
        (result.kind==='music'&&result.slug?(options.music?'':'Music control disabled'):isMusic(result) && !canSkip() ? 'Music ' + musicStatus() : '')
      res.json({
        ...result,
        answer:
          ((result.instrument || result.instruments) && disabled
            ? ''
            : result.answer) + (disabled ? ' · ' + disabled : ''),
      })
    })
  }
  plugin.stop = () => {
    dictionary?.flush()
    active = false
    busy = false
    epoch++
  }
  return plugin
}
