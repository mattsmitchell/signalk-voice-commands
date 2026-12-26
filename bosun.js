'use strict'
const {randomUUID}=require('node:crypto')
const {execFile}=require('node:child_process')
const {promisify}=require('node:util')
const {readFile}=require('node:fs/promises')
const genres='country|classic rock|pop|rock|blues|jazz|reggae|folk|soul|motown|disco|funk|hip hop|rap|r and b|alternative|indie|electronic|dance|house|classical|acoustic|bluegrass|americana|soft rock|hard rock|heavy metal|latin|gospel|easy listening|trop rock|island|caribbean|christmas|holiday|party|beach|summer|relaxing|chill|lounge|instrumental|romantic|oldies|greatest hits|fifties|sixties|seventies|eighties|nineties|two thousands|country christmas|rock and roll'.split('|').join('\n')
const jokes=`I can't understand your pirate speak. Try proper English and we might find some music.
Would you like me to call someone who knows how to operate this boat?
I understood every word individually. Together, they were a disaster.
That was a lovely noise. Did it have a purpose?
The parrot has requested subtitles.
I've checked the instruments. None of them measure what you just said.
Try again, Captain. This time with the vowels.
I can hear the sea. You're considerably less clear.
Did you want a song, or was that the audition?
One of us is speaking fluent bilge. I have my suspicions.
Try taking the winch handle out of your mouth.
I speak English, nautical English, and a little diesel. Pick one.
I asked the chart plotter. It suggested a different captain.
I've logged that as a distress call from the English language.
I'd ask you to repeat that, but I fear you might.
Even the anchor has a better grasp of the situation.
I heard the confidence. I'm still waiting for the command.
The crew has voted. You get another go.
I've forwarded that to the Department of Absolutely Not.
The good news is the boat is functioning perfectly. Check the loose nut in the salon.
Your accent just ran aground.
I have a compass, Captain. I still have no idea where you're going with that.
That sounded expensive. Let's hear it again.
Permission to blame the microphone, Captain?`
const lines=s=>s.split('\n').map(x=>x.trim()).filter(Boolean)
const clean=s=>String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/&/g,' and ').replace(/\d/g,d=>' '+'zero one two three four five six seven eight nine'.split(' ')[d]+' ').replace(/[^a-z]+/g,' ').trim()
const forecastPhrases=[
  'what is the weather forecast','give me the weather briefing','what is the weather today','repeat the morning briefing',
  'what is tomorrow s weather forecast','what is tomorrow weather forecast',"what is tomorrow's weather forecast",
  'what is the weather forecast for tomorrow','what is the weather tomorrow','tomorrow s weather','tomorrow weather',
  'what is the weather like tomorrow','give me tomorrow s weather forecast',
  'what is the weather like for the next week','what is the weather forecast for the next week',
  'what is the weather for the next seven days','give me the weekly weather forecast','weekly weather forecast',
  'weather forecast for next week','weather outlook for the next seven days','seven day forecast','next week weather'
]
const forecastFlags={today:[],tomorrow:['--tomorrow'],week:['--week']}
function forecastIntent(text){
  // Accept natural word order and Vosk possessives with/without an apostrophe.
  const query=text.replace(/['’]/g,' ').replace(/ +/g,' ')
  const prefix='(?:(?:what is|what s|whats|give me|read|tell me|repeat) (?:the |my )?)?'
  const subject='(?:weather(?: forecast| briefing| outlook)?|forecast)'
  const tomorrow=new RegExp('^'+prefix+'(?:(?:tomorrow(?: s)? '+subject+')|'+subject+'(?: like)? (?:for )?tomorrow)$')
  const week=new RegExp('^'+prefix+'(?:(?:weekly|seven day|next week) '+subject+'|'+subject+'(?: like)? (?:for )?(?:the )?next (?:week|seven days))$')
  if(tomorrow.test(query))return 'tomorrow'
  if(week.test(query))return 'week'
  if(/^(?:(?:what is|what s|whats|give me|read|tell me|repeat) (?:the |today s |my )?)?(?:weather(?: forecast| briefing)?|morning (?:weather )?briefing|forecast)(?: for today| today)?$/.test(query))return 'today'
  return null
}
function intent(text){
  if(text==='boaty recognition failure')return {kind:'misheard',answer:'Recognition failed.'}
  const forecastPeriod=forecastIntent(text)
  if(forecastPeriod)
    return {kind:'forecast',forecastPeriod,answer:'Requested '+forecastPeriod+' briefing from Boat Weather.'}
  const m=text.match(/^play (.+?)(?: (?:from|on) spotify)?$/)
  if(!m||/^(the )?music$/.test(m[1]))return null
  const media=m[1].match(/^(?:the )?(album|track|song|artist) (.+)$/)
  const song=(media?media[2]:m[1]).match(/^(.+) by (.+)$/)
  if(song && (media?['track','song'].includes(media[1]):!/^(?:something by |music by |(?:the )?playlist )/.test(m[1]))){
    const title=song[1].replace(/’/g,"'"), credit=clean(song[2])
    const query=clean(title)+' by '+credit
    if(!clean(title)||!credit||query.length>90||text.includes('[unk]'))return null
    return {kind:'selection',op:'play',query,type:'track',title,credit,
      spotify:/ (from|on) spotify$/.test(text),artist:false,playlist:false,
      answer:'Search for '+title+' by '+song[2]+'.'}
  }
  if(media){
    const query=clean(media[2])
    if(!query||query.length>90||text.includes('[unk]'))return null
    const type=media[1]==='song'?'track':media[1]
    return {kind:'selection',op:'play',query,spotify:/ (from|on) spotify$/.test(text),
      artist:type==='artist',playlist:false,...(type==='artist'?{}:{type}),answer:'Search for '+type+' '+query+'.'}
  }
  const artist=/^(?:something|music) by /.test(m[1])
  const playlist=!artist && /^(?:the )?playlist | playlist$/.test(m[1])
  let title=m[1].replace(/^(?:some |the playlist |playlist |something by |music by )/,'')
  if(playlist)title=title.replace(/ playlist$/,'').replace(/['’]s$/,'')
  else title=title.replace(/ music$/,'')
  const query=clean(title)
  if(!query||query==='playlist'||query.length>90||/\[unk\]/.test(text))return null
  return {kind:'selection',op:'play',query,spotify:/ (from|on) spotify$/.test(text),artist,playlist,
    answer:(playlist?'Search playlists for ':'Search for ')+query+'.'}
}
async function api(command,args,timeout=15000){
  const token=process.env.MA_TOKEN?.trim()
  if(!token)throw Error('Missing Music Assistant token')
  const resp=await fetch('http://127.0.0.1:8095/api',{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({command,args,message_id:randomUUID()})})
  if(!resp.ok)throw Error('Music Assistant HTTP '+resp.status)
  const data=await resp.json()
  if(data?.error || data?.error_code)throw Error('Music Assistant error')
  return data && Object.hasOwn(data,'result')? data.result:data
}
function types(row){
  return row.type?[row.type]:row.playlist?['playlist']:row.artist?['artist']:['playlist','artist']
}
// Retain apostrophes for catalogue searches. Compare whole credits, including
// featured artists, without treating a title-only hit as a match.
const musicKey=s=>clean(s).replace(/ /g,'')
function credited(item,row){
  const parts=String(item.name||'').split(/\s+[(\[]?(?:feat\.?|ft\.?|featuring)\s+/i)
  if(musicKey(parts[0])!==musicKey(row.title))return false
  const credits=[...(Array.isArray(item.artists)?item.artists:[]),item.artist,item.artist_str,parts[1]]
  return credits.some(c=>String(c?.name??c??'').split(/\s+(?:feat\.?|ft\.?|featuring|&|x)\s+|,\s*|;\s*/i)
    .some(name=>musicKey(name)===musicKey(row.credit))||musicKey(c?.name??c)===musicKey(row.credit))
}
function choose(data,row,remote){
  const groups=types(row).map(type=>(data[type+'s']||[]).filter(item=>
    item?.available!==false && typeof item.uri==='string' && item.uri &&
    (!remote || /^spotify(?:--[^:]+)?:\/\//.test(item.uri))))
  if(row.credit)return groups[0].find(item=>credited(item,row))
  const exact=groups.flat().find(item=>clean(item.name)===row.query)
  if(exact||row.artist||row.type)return exact
  return groups[0].find(item=>row.query.split(' ').every(word=>clean(item.name).split(' ').includes(word)))
}
// Only compare the title when both engines independently requested the same
// playback operation, media type and provider. Never translate artist names.
function comparable(a,b){
  return a?.kind==='selection'&&b?.kind==='selection'&&!a.dictionaryId&&!b.dictionaryId&&
    !!a.credit===!!b.credit&&a.query!==b.query&&a.spotify===b.spotify&&a.op===b.op&&types(a).join()===types(b).join()
}
function create(call=api){
  const recent=new Set()
  let playlists=new Map(), catalogue=[],due=0,loading=null,lastJokes=[],lastReply=0
  function refresh(options){
    if(!options.musicSearch||!options.music||!process.env.MA_TOKEN||Date.now()<due||loading)return
    loading=Promise.allSettled(['playlists','artists','albums'].map(kind=>call('music/'+kind+'/library_items',
      kind!=='playlists'?{favorite:true,limit:100}:{limit:300}))).then(results=>{
      const library=results[0].value
      const items=Array.isArray(library)?library:library?.items
      playlists=new Map()
      for(const item of Array.isArray(items)?items:[]){
        const key=clean(item.name)
        if(!key || item.available===false || typeof item.uri!=='string' || !item.uri)continue
        // Fall through to live search for duplicate names.
        playlists.set(key,playlists.has(key)?null:{name:item.name,uri:item.uri})
      }
      const names=results.flatMap(r=>Array.isArray(r.value)?r.value:r.value?.items||[]).map(i=>clean(i.name)).filter(n=>n && n.length<=70)
      if(names.length||results.every(r=>r.status==='fulfilled'))catalogue=names
      due=Date.now()+(results.every(r=>r.status==='fulfilled')?3600000:300000)
    }).finally(()=>{loading=null})
    return loading
  }
  function phrases(o){
    const tips=forecastPhrases
    if(!o.musicSearch||!o.music)return tips
    return tips.concat(['play album','play track','play song','play artist','play something by','play music by','play some','play the playlist','playlist from spotify','play madonna','play motown','play taylor swift','from spotify','on spotify','play country christmas music from spotify'],
      lines(o.genres??genres).map(clean).filter(s=>s&&s.length<=80).map(s=>'play '+s+' music'),
      [...recent].reverse().map(s=>'play '+s),
      catalogue.map(s=>'play '+s))
  }
  function joke(options){
    const level=Number(options.attitude??5)
    if(!level||Date.now()-lastReply<30000)return null
    lastReply=Date.now()
    if(level===1)return 'Please repeat that, Captain.'
    const pool=lines(options.pirateLines??jokes).filter(s=>s.length<=220)
    const available=pool.slice(0,Math.ceil(pool.length*(level-1)/4)).filter(s=>!lastJokes.includes(s))
    const choices=available.length?available:pool.slice(0,Math.ceil(pool.length*(level-1)/4))
    const line=choices[Math.floor(Math.random()*choices.length)]||'Please repeat that, Captain.'
    lastJokes=[line,...lastJokes].slice(0,Math.min(6,Math.max(0,choices.length-1)))
    return line
  }
  async function compare(row,o,allowed){
    const queries=[row.query,row.recording.alternative]
    const requests=[row,{...row,query:queries[1],...row.recording.trackAlternative}]
    const matches=[null,null]
    const genre=queries.map(q=>!row.artist&&!row.playlist&&!row.type&&lines(o.genres??genres).some(g=>clean(g)===q))
    for(const remote of (row.spotify?[true]:o.spotifySearch?[false,true]:[false])){
      if(!allowed()||remote&&!o.spotifySearch)return null
      await Promise.all(queries.map(async(query,i)=>{
        if(matches[i])return
        const result=await call('music/search',{search_query:requests[i].title||query,media_types:types(row),limit:20,
          ...(remote?{providers:['spotify']}:{library_only:true})},remote?30000:15000)
        matches[i]=choose(result,requests[i],remote)
      }))
      if(matches.every(Boolean)||(row.credit&&matches.some(Boolean)))break
    }
    row.candidates=matches.map(m=>m?String(m.name).slice(0,120):null)
    const [a,b]=matches
    const same=a&&b&&a.uri===b.uri
    const winner=same?0:a&&!b&&!genre[1]&&(row.credit||clean(a.name)===queries[0])?0:
      b&&!a&&!genre[0]&&(row.credit||clean(b.name)===queries[1])?1:-1
    if(winner<0){
      row.clarification=true
      row.recording.winner='Conflict'
      row.answer='Did you mean '+queries[0]+' or '+queries[1]+'? Please repeat the full play request.'
      return null
    }
    row.recording.winner=same?'Same catalogue item':winner?'Whisper catalogue match':'Vosk catalogue match'
    if(row.credit)row.matchedRequest=queries[winner]
    row.answer='Matched '+matches[winner].name+'.'
    return matches[winner]
  }
  async function play(row,o,allowed){
    const args={search_query:row.title||row.query,media_types:types(row),limit:20}
    const started=Date.now()
    let item=!row.recording?.alternative&&!row.type&&!row.spotify && !row.artist && Date.now()<due && playlists.get(row.query)
    row.playlistCacheHit=!!item
    try {
      if(row.recording?.alternative){
        item=await compare(row,o,allowed)
        if(!item)return row.clarification?row.answer:'Cancelled'
      }
      if(!item&&!row.spotify)item=choose(await call('music/search',{...args,library_only:true}),row,false)
      if(!item&&!row.spotify&&!row.artist&&!row.playlist&&!row.type&&lines(o.genres??genres).some(g=>clean(g)===row.query)){
        // Optional on older Music Assistant servers without a genre controller.
        try{
          const matches=await call('music/genres/library_items',{search:row.query,limit:25})
          const genre=matches.find(g=>clean(g.name)===row.query)
          if(genre && /^\d+$/.test(String(genre.item_id))){
            const tracks=await call('music/tracks/library_items',{genre:Number(genre.item_id),limit:50})
            const uris=tracks.filter(t=>t.available!==false&&typeof t.uri==='string').map(t=>t.uri)
            if(uris.length)item={name:genre.name,uri:uris}
          }
        }catch{}
      }
      if(!item && o.spotifySearch)item=choose(await call('music/search',{...args,providers:['spotify']},30000),row,true)
    }finally{
      row.searchMs=Date.now()-started
    }
    if(!item&&row.type)return 'No matching '+row.type+' for '+row.query+'.'
    if(!item)return (row.playlist?'No matching playlist for ':'No matching playlist or artist for ')+row.query+'.'
    if(!allowed())return 'Cancelled'
    row.selected=String(item.name).slice(0,120)
    const playbackStart=Date.now()
    try{
      const result=await call('player_queues/play_media',{queue_id:o.queue.trim(),media:item.uri,option:'replace'},45000)
      if(!(result===null||result===true||result?.success===true))return 'Playback unconfirmed'
      const name=row.credit?(row.matchedRequest||row.query):clean(item.name)
      if(name&&name.length<=70){
        recent.delete(name)
        recent.add(name)
        if(recent.size>50)recent.delete(recent.values().next().value)
      }
      return 'Request accepted'
    }finally{
      row.playbackMs=Date.now()-playbackStart
    }
  }
  return {play,refresh,phrases,joke}
}
function spokenWeather(s,period='today'){
  const text=s.trim()
  return (period==='today'?text.replace(/^.*?(?=Here's today's weather, from )/,''):text)
    .replace(/(\d{1,2}(?::\d{2})?)\s*([ap])[.,]?\s*m\.?(?=\s|$|[,!])/gi,
      (_,time,letter)=>time+' '+letter.toUpperCase()+' M'+(_.endsWith('.')?'.':''))
}
async function forecast(period='today',run=promisify(execFile),read=readFile){
  const script='/home/matt/docker/boat-weather/weather.py'
  try{
    if(!Object.hasOwn(forecastFlags,period))throw Error()
    const flags=forecastFlags[period]
    const source=await read(script,'utf8')
    // Older scripts silently ignore unknown arguments; never return today's
    // forecast when the user asked for tomorrow or the week.
    if(!source.includes('--preview')||flags.some(flag=>!source.includes(flag)))throw Error()
    const {stdout}=await run('/usr/bin/systemd-run',
      ['--quiet','--wait','--pipe','--collect','--uid=matt','--property=RuntimeMaxSec=95s',
       '--property=EnvironmentFile=/home/matt/docker/boat-assistant/secrets.env',
       '/usr/bin/python3','-B',script,'--preview',...flags],{timeout:100000,maxBuffer:32768})
    const answer=stdout.trim().replace(/\s+/g,' ')
    if(!answer||answer.length>3000||/token|authorization|traceback/i.test(answer))throw Error()
    if(period==='tomorrow'&&!answer.includes("Here's tomorrow's weather, from "))throw Error()
    if(period==='week'&&!answer.includes("Here's the seven day outlook, including today, from "))throw Error()
    const speech=spokenWeather(answer,period)
    if(speech.length>1000)throw Error()
    return speech
  }catch{return 'The requested weather briefing is unavailable.'}
}
module.exports={comparable,spokenWeather,create,intent,forecast,forecastPhrases,genres,jokes}
