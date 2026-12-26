const test=require('node:test')
const assert=require('node:assert/strict')
const {create,intent,spokenWeather}=require('./bosun')
const {pack}=require('./vocabulary')
const cfg={music:true,musicSearch:true,spotifySearch:true,queue:'helm'}
test('wake-only change updates revision and music vocabulary fits Android format',()=>{
  const extras=create().phrases(cfg)
  const a=pack([],{},['pico'],extras), b=pack([],{wakePhrases:'Hey Emma'},['pico'],extras)
  assert.notEqual(a.revision,b.revision)
  assert.deepEqual(b.wake,['hey emma'])
  assert.equal(b.aisCount,1)
  assert.ok(b.phrases.includes('play country christmas music from spotify'))
  assert.ok(b.phrases.includes('what is the weather forecast'))
  assert.ok(pack([],{wakePhrases:' '}).error)
})
test('explicit Spotify skips library and rejects other providers',async()=>{
  const calls=[]
  const engine=create(async(cmd,args)=>{
    calls.push([cmd,args])
    return cmd==='music/search'?{playlists:[{name:'country christmas',uri:'library://playlist/1'},{name:'Country Christmas Hits',uri:'spotify://playlist/123'}]}:null
  })
  const row=intent('play country christmas music from spotify')
  assert.equal(row.query,'country christmas')
  assert.equal(await engine.play(row,cfg,()=>true),'Request accepted')
  assert.deepEqual(calls[0][1].providers,['spotify'])
  assert.equal(calls[1][1].media,'spotify://playlist/123')
  assert.equal(calls.length,2)
})
test('local playlist first, artist requests and cancelled playback',async()=>{
  let plays=0
  const engine=create(async(cmd,args)=>{
    if(cmd==='music/search'){
      assert.equal(args.library_only,true)
      return {playlists:[{name:'Touch of Country',uri:'library://playlist/7'}],artists:[{name:'Jimmy Buffett',uri:'library://artist/8'}]}
    }
    plays++
    return null
  })
  await engine.play(intent('play touch of country'),cfg,()=>true)
  await engine.play(intent('play something by jimmy buffett'),cfg,()=>true)
  await engine.play(intent('play touch of country'),cfg,()=>false)
  assert.equal(plays,2)
  assert.equal(intent('play music'),null)
})
test('local genre resolves only exact library genre before Spotify',async()=>{
  const engine=create(async(cmd,args)=>{
    if(cmd==='music/search')return {}
    if(cmd==='music/genres/library_items')return [{name:'Jazz',item_id:'42'}]
    if(cmd==='music/tracks/library_items'){assert.equal(args.genre,42);return [{uri:'library://track/7'}]}
    assert.deepEqual(args.media,['library://track/7'])
    return null
  })
  assert.equal(await engine.play(intent('play jazz music'),cfg,()=>true),'Request accepted')
})
test('unknown speech has no operation and replies respect cooldown',()=>{
  const b=create()
  assert.equal(intent('boaty recognition failure').kind,'misheard')
  assert.equal(intent('play [unk]'),null)
  assert.equal(b.joke({attitude:0}),null)
  assert.ok(b.joke({attitude:5}))
  assert.equal(b.joke({attitude:5}),null)
})
test('forecast preserves warnings and separates A M and P M',()=>{
  assert.equal(intent('what is the weather forecast').kind,'forecast')
  assert.equal(spokenWeather("Morning, Sugar Shack. Here's today's weather, from GFS. Rain at 8 AM and 3 P M. Strong winds."),"Here's today's weather, from GFS. Rain at 8 A M and 3 P M. Strong winds.")
  assert.equal(spokenWeather("I am expecting rain at 9:30am, clearing by 2 P, M.", "tomorrow"), "I am expecting rain at 9:30 A M, clearing by 2 P M.")
})
for(const timeout of [false,true])test('voice PUT sends once, no announcement on '+(timeout?'timeout':'success'),async t=>{
  const fs=require('node:fs')
  const dir=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'voice-play-'))
  const oldToken=process.env.MA_TOKEN, oldFetch=global.fetch
  t.after(()=>{
    global.fetch=oldFetch
    if(oldToken===undefined)delete process.env.MA_TOKEN
    else process.env.MA_TOKEN=oldToken
    fs.rmSync(dir,{recursive:true,force:true})
  })
  process.env.MA_TOKEN='test'
  let put,plays=0,spoken=0
  global.fetch=async(url,init)=>{
    const req=JSON.parse(init.body||'{}')
    if(url.endsWith('/say'))spoken++
    if(req.command==='player_queues/play_media'){
      plays++
      if(timeout)throw new DOMException('timeout','TimeoutError')
    }
    const result=url.endsWith('/status')?{busy:false}:req.command==='music/search'?
      {playlists:[{name:'Island',uri:'library://playlist/1'}]}:
      req.command==='player_queues/play_media'?null:[]
    return {ok:true,json:async()=>result}
  }
  const plugin=require('./index')({registerActionHandler:(ctx,path,fn)=>{put=fn},getDataDirPath:()=>dir,getSelfPath:()=>undefined})
  const request={text:'play island',id:'test1',issuedAt:new Date().toISOString()}
  const send=cb=>put('vessels.self','voice.command',request,cb)
  plugin.start({...cfg,musicSearch:false})
  assert.equal(send().statusCode,403)
  plugin.stop()
  plugin.start({...cfg,speak:true})
  request.id='test2'
  let resolve
  const done=new Promise(r=>{resolve=r})
  assert.equal(send(resolve).statusCode,202)
  assert.equal(send().statusCode,409)
  assert.equal((await done).statusCode,timeout?502:200)
  assert.equal(send().statusCode,timeout?409:200)
  assert.equal(spoken,0)
  assert.equal(plays,1)
  plugin.stop()
})

test('cached playlist gets 45s and a timeout never resubmits playback',async t=>{
  const token=process.env.MA_TOKEN
  t.after(()=>{if(token===undefined)delete process.env.MA_TOKEN;else process.env.MA_TOKEN=token})
  process.env.MA_TOKEN='test'
  let plays=0
  const music=create(async(command,args,timeout)=>{
    if(command==='music/playlists/library_items')return [{name:'Touch of Country',uri:'library://playlist/15'}]
    if(command==='music/artists/library_items')return []
    assert.equal(command,'player_queues/play_media')
    assert.equal(args.media,'library://playlist/15')
    assert.equal(timeout,45000)
    plays++
    throw new DOMException('timeout','TimeoutError')
  })
  await music.refresh(cfg)
  const row={query:'touch of country'}
  await assert.rejects(music.play(row,cfg,()=>true),{name:'TimeoutError'})
  assert.equal(plays,1)
  assert.equal(row.playlistCacheHit,true)
  assert.ok(row.searchMs>=0 && row.playbackMs>=0)
})


test('tomorrow and week requests select distinct forecast periods and vocabulary',()=>{
  const phrases={
    'what is tomorrow\'s weather forecast':'tomorrow',
    'what is tomorrow s weather forecast':'tomorrow',
    'what is the weather forecast for tomorrow':'tomorrow',
    'what is the weather like tomorrow':'tomorrow',
    'what is the weather like for the next week':'week',
    'what is the weather for the next seven days':'week',
    'give me the weekly weather forecast':'week',
    'seven day forecast':'week'
  }
  for(const [phrase,period] of Object.entries(phrases)){
    assert.equal(intent(phrase)?.forecastPeriod,period,phrase)
  }
  assert.equal(intent('what is the weather forecast').forecastPeriod,'today')
  assert.equal(intent('repeat the morning briefing').forecastPeriod,'today')
  assert.equal(intent('play tomorrow').kind,'selection')
  assert.equal(intent('what is the weather yesterday'),null)
  const vocabulary=pack([],{},[],create().phrases({music:false}))
  for(const phrase of Object.keys(phrases))assert.ok(vocabulary.phrases.includes(phrase),phrase)
})

test('systemd preview calls correct flags, rejects stale scripts and mismatched output',async()=>{
  const {forecast}=require('./bosun')
  const calls=[]
  const source=async()=>'--preview --tomorrow --week'
  const run=async(command,args)=>{
    calls.push([command,args])
    const stdout=args.includes('--week')?
      "Let me consult my crystal ball. Here's the seven day outlook, including today, from E C M W F.":args.includes('--tomorrow')?
      "Attention, Sugar Shack. Here's tomorrow's weather, from G F S. Strong winds.": 
      "Hello, crew. Here's today's weather, from E C M W F."
    return {stdout}
  }
  assert.equal(await forecast('today',run,source),"Here's today's weather, from E C M W F.")
  assert.match(await forecast('tomorrow',run,source),/^Attention, Sugar Shack.*tomorrow/)
  assert.match(await forecast('week',run,source),/^Let me consult my crystal ball/)
  assert.deepEqual(calls.map(c=>c[1].slice(c[1].indexOf('--preview'))),[
    ['--preview'],['--preview','--tomorrow'],['--preview','--week']
  ])
  assert.ok(calls.every(c=>c[0]==='/usr/bin/systemd-run'&&c[1].includes('--uid=matt')))
  const unavailable='The requested weather briefing is unavailable.'
  assert.equal(await forecast('week',run,async()=>'--preview'),unavailable)
  assert.equal(calls.length,3)
  assert.equal(await forecast('invalid',run,source),unavailable)
  assert.equal(await forecast('week',async()=>({stdout:"Here's today's weather, from G F S."}),source),unavailable)
  assert.equal(await forecast('tomorrow',async()=>{throw Error('failed')},source),unavailable)
})

test('voice PUT passes selected horizon and retains opt-in',async t=>{
  const fs=require('node:fs')
  const dir=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'voice-weather-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const features=require('./bosun')
  const calls=[]
  t.mock.method(features,'forecast',async period=>{calls.push(period);return 'Forecast '+period+'.'})
  let put
  const plugin=require('./index')({
    registerActionHandler:(ctx,path,fn)=>{put=fn},
    getDataDirPath:()=>dir,
    getSelfPath:()=>undefined
  })
  plugin.start({weather:false,speak:false})
  assert.equal(put('vessels.self','voice.command',{text:'what is tomorrow s weather forecast',id:'disabled'}).statusCode,403)
  plugin.stop()
  plugin.start({weather:true,speak:false})
  for(const [id,text,period] of [
    ['tomorrow','what is tomorrow s weather forecast','tomorrow'],
    ['week','what is the weather like for the next week','week'],
    ['today','what is the weather forecast','today']
  ]){
    let resolve
    const done=new Promise(r=>{resolve=r})
    const result=put('vessels.self','voice.command',{text,id},resolve)
    assert.equal(result.statusCode,202)
    assert.equal((await done).message,'Forecast '+period+'.')
  }
  assert.deepEqual(calls,['tomorrow','week','today'])
  plugin.stop()
})

test('playlist agreement keeps provider, action and actual title distinct',()=>{
  const sig=text=>require('./audio').signature(intent('play '+text))
  const country='touch of country playlist from spotify'
  assert.equal(sig(country),sig('a '+country))
  assert.equal(sig('taylor swift playlist from spotify'),sig("taylor swift's playlist from spotify"))
  assert.equal(sig('taylor swift playlist from spotify'),sig('taylor swift’s playlist on spotify'))
  assert.notEqual(sig(country),sig('touch of country playlist'))
  assert.notEqual(sig(country),sig('touch of country from spotify'))
  for(const suffix of [' from spotify',' playlist from spotify'])
    assert.notEqual(sig('motown'+suffix),sig('madonna'+suffix))
  assert.equal(intent('play a touch of country playlist').query,'a touch of country')
  assert.equal(intent('play playlist'),null)
})
test('explicit Spotify playlist searches by title and never substitutes an artist',async()=>{
  const calls=[]
  const engine=create(async(cmd,args)=>{
    calls.push([cmd,args])
    return cmd==='music/search'?{artists:[{name:'Taylor Swift',uri:'spotify://artist/1'}],
      playlists:[{name:'This Is Taylor Swift',uri:'spotify://playlist/2'}]}:null
  })
  const row=intent("play taylor swift's playlist from spotify")
  assert.equal(await engine.play(row,cfg,()=>true),'Request accepted')
  assert.deepEqual(calls[0][1],{providers:['spotify'],media_types:['playlist'],limit:20,search_query:'taylor swift'})
  assert.equal(calls[1][1].media,'spotify://playlist/2')
  assert.equal(calls.length,2)
})

test('different media types, aliases and sources cannot enter catalogue arbitration',()=>{
  const {comparable}=require('./bosun')
  const a=intent('play motown')
  for(const text of ['play madonna from spotify','play madonna playlist','play artist madonna','play album madonna','play song madonna'])
    assert.equal(comparable(a,intent(text)),false)
  assert.equal(comparable(a,{...intent('play madonna'),dictionaryId:'mapped'}),false)
})
test('unresolved candidate gets Spotify fallback, local winner remains available',async()=>{
  const calls=[]
  const music=create(async(cmd,args)=>{
    calls.push(args)
    if(cmd==='player_queues/play_media')return null
    return args.search_query==='island'?{playlists:[{name:'Island',uri:'library://playlist/1'}]}:{}
  })
  const row={...intent('play island'),recording:{alternative:'eye land'}}
  assert.equal(await music.play(row,cfg,()=>true),'Request accepted')
  assert.deepEqual(calls.map(a=>a.search_query),['island','eye land','eye land',undefined])
  assert.equal(calls[2].providers[0],'spotify')
  assert.equal(calls[3].media,'library://playlist/1')
  assert.ok(music.phrases(cfg).includes('play island'))
})
test('Spotify disabled, timeout and cancelled comparisons cannot cause unintended playback',async()=>{
  let plays=0
  const music=create(async(cmd,args)=>{
    if(cmd==='player_queues/play_media')plays++
    if(args.providers)throw Error('timeout')
    return {}
  })
  const row=()=>({...intent('play island'),recording:{alternative:'eye land'}})
  assert.match(await music.play(row(),{...cfg,spotifySearch:false},()=>true),/Did you mean/)
  await assert.rejects(music.play(row(),cfg,()=>true),/timeout/)
  assert.equal(await music.play(row(),cfg,()=>false),'Cancelled')
  assert.equal(plays,0)
})
test('album and track queries restrict search to requested type',async()=>{
  for(const type of ['album','track']){
    const music=create(async(cmd,args)=>{
      if(cmd==='player_queues/play_media')return null
      assert.deepEqual(args.media_types,[type])
      return {[type+'s']:[{name:'Day Trip',uri:'spotify://'+type+'/2'}]}
    })
    assert.equal(await music.play(intent('play '+type+' day trip from spotify'),cfg,()=>true),'Request accepted')
  }
})

test('qualified Spotify song requires matching artist or featured credit',async()=>{
  let plays=0
  const music=create(async(cmd,args)=>{
    if(cmd==='player_queues/play_media'){plays++;return null}
    assert.deepEqual(args.providers,['spotify'])
    return {tracks:[{name:"I'm On A Boat (feat. T-Pain)",uri:'spotify://track/8'}]}
  })
  for(const prefix of ['play song','play track','play']){
    const row=intent(prefix+" i'm on a boat by t pain from spotify")
    assert.equal(await music.play(row,cfg,()=>true),'Request accepted')
  }
  assert.match(await music.play(intent("play i'm on a boat by pain from spotify"),cfg,()=>true),/No matching/)
  assert.equal(plays,3)
})
