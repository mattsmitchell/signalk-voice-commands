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
  assert.equal(spokenWeather("Morning, Sugar Shack. Here's today's weather, from GFS. Rain at 8 AM and 3 P M. Strong winds."),"Here's today's weather, from GFS. Rain at 8 A, M and 3 P, M. Strong winds.")
})
test('voice PUT opt-in, pending duplicate and final duplicate send one playback request',async t=>{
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
  let put,plays=0
  global.fetch=async(url,init)=>{
    const req=JSON.parse(init.body||'{}')
    if(req.command==='player_queues/play_media')plays++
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
  plugin.start(cfg)
  request.id='test2'
  let resolve
  const done=new Promise(r=>{resolve=r})
  assert.equal(send(resolve).statusCode,202)
  assert.equal(send().statusCode,409)
  assert.equal((await done).statusCode,200)
  assert.equal(send().statusCode,200)
  assert.equal(plays,1)
  plugin.stop()
})
