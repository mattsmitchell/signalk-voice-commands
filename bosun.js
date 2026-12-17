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
function intent(text){
  if(text==='boaty recognition failure')return {kind:'misheard',answer:'Recognition failed.'}
  if(/^(?:(?:what is|what's|whats|give me|read|tell me|repeat) (?:the |today s |my )?)?(?:weather(?: forecast| briefing)?|morning (?:weather )?briefing|forecast)(?: for today| today)?$/.test(text))
    return {kind:'forecast',answer:'Current daily briefing from Boat Weather.'}
  const m=text.match(/^play (.+?)(?: (?:from|on) spotify)?$/)
  if(!m||/^(the )?music$/.test(m[1]))return null
  const query=clean(m[1].replace(/^(?:some |the playlist |playlist |something by |music by )/,'').replace(/ music$/,''))
  if(!query||query.length>90||/\[unk\]/.test(text))return null
  return {kind:'selection',op:'play',query,spotify:/ (from|on) spotify$/.test(text),artist:/^play (something|music) by /.test(text),answer:'Search for '+query+'.'}
}
async function api(command,args,timeout=5000){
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
function choose(data,row,remote){
  const exact=item=>clean(item.name)===row.query
  const valid=item=>typeof item.uri==='string' && item.available!==false &&
    (!remote || /^spotify(?:--[^:]+)?:\/\//.test(item.uri))
  const lists=(data.playlists||[]).filter(valid)
  const artists=(data.artists||[]).filter(valid)
  if(!row.artist){
    const list=lists.find(exact)
    if(list)return list
  }
  const artist=artists.find(exact)
  if(artist)return artist
  if(row.artist)return null
  const matches=lists.find(item=>row.query.split(' ').every(word=>clean(item.name).split(' ').includes(word)))
  return matches
}
function create(call=api){
  let playlists=new Map(), catalogue=[],due=0,loading=null,lastJokes=[],lastReply=0
  function refresh(options){
    if(!options.musicSearch||!options.music||!process.env.MA_TOKEN||Date.now()<due||loading)return
    loading=Promise.allSettled(['playlists','artists'].map(kind=>call('music/'+kind+'/library_items',
      kind==='artists'?{favorite:true,limit:100}:{limit:300}))).then(results=>{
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
      due=Date.now()+(results.every(r=>r.status==='fulfilled')?86400000:300000)
    }).finally(()=>{loading=null})
    return loading
  }
  function phrases(o){
    const tips=['what is the weather forecast','give me the weather briefing','what is the weather today','repeat the morning briefing']
    if(!o.musicSearch||!o.music)return tips
    return tips.concat(['play something by','play music by','play some','play the playlist','from spotify','on spotify','play country christmas music from spotify'],
      lines(o.genres??genres).map(clean).filter(s=>s&&s.length<=80).map(s=>'play '+s+' music'),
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
  async function play(row,o,allowed){
    const args={search_query:row.query,media_types:['playlist','artist'],limit:20}
    const started=Date.now()
    let item=!row.spotify && !row.artist && Date.now()<due && playlists.get(row.query)
    row.playlistCacheHit=!!item
    try {
      if(!item&&!row.spotify)item=choose(await call('music/search',{...args,library_only:true}),row,false)
      if(!item&&!row.spotify&&!row.artist&&lines(o.genres??genres).some(g=>clean(g)===row.query)){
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
      if(!item && o.spotifySearch)item=choose(await call('music/search',{...args,providers:['spotify']}),row,true)
    }finally{
      row.searchMs=Date.now()-started
    }
    if(!item)return 'No matching playlist or artist for '+row.query+'.'
    if(!allowed())return 'Cancelled'
    row.selected=String(item.name).slice(0,120)
    const playbackStart=Date.now()
    try{
      const result=await call('player_queues/play_media',{queue_id:o.queue.trim(),media:item.uri,option:'replace'},45000)
      return result===null||result===true||result?.success===true?'Request accepted':'Playback unconfirmed'
    }finally{
      row.playbackMs=Date.now()-playbackStart
    }
  }
  return {play,refresh,phrases,joke}
}
function spokenWeather(s){
  return s.trim().replace(/^.*?(?=Here's today's weather, from )/,'')
    .replace(/(\d{1,2}(?::\d{2})?)\s*([ap])\.?\s*m\.?(?=\s|$|[,!])/gi,
      (_,time,letter)=>time+' '+letter.toUpperCase()+', M'+(_.endsWith('.')?'.':''))
}
async function forecast(){
  const script='/home/matt/docker/boat-weather/weather.py'
  try{
    if(!(await readFile(script,'utf8')).includes('--preview'))throw Error()
    const {stdout}=await promisify(execFile)('/usr/bin/systemd-run',
      ['--quiet','--wait','--pipe','--collect','--uid=matt','--property=RuntimeMaxSec=95s',
       '--property=EnvironmentFile=/home/matt/docker/boat-assistant/secrets.env',
       '/usr/bin/python3','-B',script,'--preview'],{timeout:100000,maxBuffer:32768})
    const answer=stdout.trim().replace(/\s+/g,' ')
    if(!answer||answer.length>3000||/token|authorization|traceback/i.test(answer))throw Error()
    return spokenWeather(answer)
  }catch{return 'The updated weather briefing is unavailable.'}
}
module.exports={spokenWeather,create,intent,forecast,genres,jokes}
