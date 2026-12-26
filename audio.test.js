'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {Readable}=require('node:stream')
const {randomUUID}=require('node:crypto')
function fixture(t,whisper,settings={}){
  const key=process.env.GROQ_API_KEY
  process.env.GROQ_API_KEY='mock'
  const dir=fs.mkdtempSync('/tmp/voice-audio-')
  const routes={},calls=[],writes=[]
  let put
  const plugin=require('./index')({getDataDirPath:()=>dir,registerActionHandler:(_,p,f)=>put=f,
    getPath:()=>settings.testVessels||{},
    getSelfPath:k=>settings.testVessels&&k==='navigation.position'?{value:{latitude:0,longitude:0},timestamp:new Date().toISOString()}:k==='electrical.czone'?{Salon_Lights:{switch:{state:{value:true}}}}:undefined,
    putSelfPath:(...args)=>{writes.push(args);return {state:'COMPLETED',statusCode:200}}})
  const options={audioMode:'compare',circuits:[{slug:'Salon_Lights',enabled:true}],...settings}
  const get=(p,f)=>routes[p]=f
  plugin.registerWithRouter({get,access:role=>{assert.equal(role,'readwrite');return {get,post:get}}})
  plugin.start(options)
  t.after(()=>{plugin.stop();fs.rmSync(dir,{recursive:true,force:true})
    if(key===undefined)delete process.env.GROQ_API_KEY
    else process.env.GROQ_API_KEY=key})
  t.mock.method(global,'fetch',async(url,opts)=>{
    calls.push(url)
    if(url.endsWith('/status'))return Response.json({busy:false})
    if(url.endsWith('/api')&&settings.testMA)return Response.json(settings.testMA(JSON.parse(opts.body)))
    if(url.endsWith('/transcriptions')){
      if(!whisper)throw Error('offline')
      return Response.json({text:whisper})
    }
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({label:'solar production',score:98})}}]})
  })
  async function send(text,id=randomUUID(),bad=false){
    const wav=Buffer.alloc(3244)
    wav.write('RIFF');wav.writeUInt32LE(3236,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
    wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(bad?8000:16000,24)
    wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34)
    wav.write('data',36);wav.writeUInt32LE(3200,40)
    const body=new FormData()
    body.append('command',JSON.stringify({id,text,issuedAt:new Date().toISOString(),deviceId:'tablet',decodeMs:87}))
    body.append('audio',new Blob([wav],{type:'audio/wav'}),'command.wav')
    const response=new Response(body)
    const bytes=Buffer.from(await response.arrayBuffer())
    const req=Readable.from([bytes])
    req.headers={'content-type':response.headers.get('content-type'),'content-length':bytes.length,authorization:'Bearer mock'}
    return routes['/audio'](req,{status(){return this},json:v=>v})
  }
  return {send,writes,calls,read:p=>routes[p]({},{json:v=>v}),restart(){plugin.stop();plugin.start(options)},
    local:text=>put('vessels.self','voice.command',{text,id:randomUUID(),issuedAt:new Date().toISOString(),deviceId:'tablet'})}
}
test('Whisper rescues a question, auto learns only clean phrase, works offline after restart',async t=>{
  const phrase='how much sunshine are we harvesting'
  const f=fixture(t,'Hey Bosun, '+phrase+'?',{aiMode:'answer',autoLearn:true})
  const before=f.read('/vocabulary').revision
  const result=await f.send('how much songs shine are we hard listening')
  assert.equal(result.statusCode,200)
  assert.equal(f.read('/history')[0].recording.winner,'Whisper')
  assert.equal(f.read('/history')[0].autoLearned,true)
  assert.notEqual(f.read('/vocabulary').revision,before)
  assert.ok(f.read('/vocabulary').phrases.includes(phrase))
  assert.ok(!f.read('/vocabulary').phrases.includes('how much songs shine are we hard listening'))
  f.restart()
  delete process.env.GROQ_API_KEY
  assert.equal(f.local(phrase).statusCode,200)
  assert.equal(f.calls.length,2)
})
test('matching action dispatches once even with concurrent duplicate',async t=>{
  const f=fixture(t,'Turn the salon lights on.')
  const id=randomUUID()
  const results=await Promise.all([f.send('turn on salon lights',id),f.send('turn on salon lights',id)])
  assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,409])
  assert.equal(f.writes.length,1)
  assert.equal(f.calls.length,1)
})
test('conflicting actions and Whisper-only actions cannot switch',async t=>{
  const f=fixture(t,'Turn off salon lights.')
  assert.equal((await f.send('turn on salon lights')).statusCode,422)
  assert.equal((await f.send('[unk]')).statusCode,422)
  assert.equal(f.writes.length,0)
})
test('local and fallback never upload resolved readings',async t=>{
  const f=fixture(t,null,{audioMode:'fallback'})
  assert.equal((await f.send('wind speed')).statusCode,200)
  assert.equal((await f.send('wind speed',randomUUID(),true)).statusCode,400)
  assert.equal(f.calls.length,0)
})
test('Whisper failure retains local reading',async t=>{
  const f=fixture(t,null)
  assert.equal((await f.send('wind speed')).statusCode,200)
  assert.equal(f.read('/history')[0].recording.error,'Unavailable')
})
test('Whisper rescue respects instrument permissions',async t=>{
  const f=fixture(t,'Wind speed',{actions:{'environment.wind.speedTrue':false}})
  assert.equal((await f.send('[unk]')).statusCode,403)
})
test('already understood Whisper wording enters grammar without another cloud call',async t=>{
  const phrase='how cold is the refrigerator'
  const f=fixture(t,phrase,{autoLearn:true,aiMode:'answer'})
  assert.equal((await f.send('how cold is [unk]')).statusCode,200)
  assert.ok(f.read('/vocabulary').phrases.includes(phrase))
  assert.equal(f.calls.length,1)
})
test('opt out keeps both recordings and model calls local',async t=>{
  const f=fixture(t,'wind speed',{audioMode:'local'})
  assert.equal((await f.send('wind speed')).statusCode,200)
  assert.equal(f.calls.length,0)
  assert.equal(f.read('/history')[0].recording.whisper,undefined)
})

for(const first of ['motown','madana']){
  test('Spotify audio comparison with '+first,async t=>{
    const before=process.env.MA_TOKEN
    t.after(()=>{if(before===undefined)delete process.env.MA_TOKEN;else process.env.MA_TOKEN=before})
    const calls=[]
    const f=fixture(t,'play madonna from spotify',{music:true,queue:'helm',musicSearch:true,spotifySearch:true,speak:false,
      testMA:({command,args})=>{
        calls.push({command,args})
        if(command==='player_queues/play_media')return null
        if(args.search_query==='motown')return {playlists:[{name:'Motown Hits',uri:'spotify://playlist/1'}]}
        if(args.search_query==='madonna')return {artists:[{name:'Madonna',uri:'spotify--abc://artist/2'}]}
        return {}
      }})
    process.env.MA_TOKEN='test'
    const result=await f.send('play '+first+' from spotify')
    const row=f.read('/history')[0]
    assert.deepEqual(calls.slice(0,2).map(x=>x.args.search_query),[first,'madonna'])
    assert.ok(calls.slice(0,2).every(x=>x.args.providers[0]==='spotify'))
    if(first==='motown'){
      assert.equal(result.statusCode,422)
      assert.match(row.answer,/motown or madonna/)
      assert.equal(calls.length,2)
    }else{
      assert.equal(result.statusCode,200)
      assert.equal(calls.length,3)
      assert.equal(calls[2].args.media,'spotify--abc://artist/2')
      assert.equal(row.selected,'Madonna')
    }
  })
}

for(const heard of ['deep p','deep bay']){
  test('local credited song beats garbled Vosk artist '+heard,async t=>{
    const before=process.env.MA_TOKEN
    t.after(()=>{if(before===undefined)delete process.env.MA_TOKEN;else process.env.MA_TOKEN=before})
    const calls=[]
    const f=fixture(t,"play i'm on a boat by t-pain",{music:true,queue:'helm',musicSearch:true,spotifySearch:true,speak:false,
      testMA:({command,args})=>{
        calls.push({command,args})
        if(command==='player_queues/play_media')return null
        if(args.search_query!=="i'm on a boat")return {tracks:[]}
        return {tracks:[{name:"I'm On A Boat",artists:[{name:'Other'}],uri:'library://track/1'},
          {name:"I'm On A Boat",artists:[{name:'The Lonely Island'},{name:'T-Pain'}],uri:'library://track/2'}]}
      }})
    process.env.MA_TOKEN='test'
    const result=await f.send('play i monique boat by '+heard)
    assert.equal(result.statusCode,200)
    assert.equal(calls.length,3)
    assert.ok(calls.slice(0,2).every(x=>x.args.library_only&&x.args.media_types.join()==='track'))
    assert.equal(calls[2].args.media,'library://track/2')
    assert.equal(f.read('/history')[0].recording.winner,'Whisper catalogue match')
  })
}

for(const [vosk,whisper,extra,winner] of [
  ['tomorrow','kumo',null,'Whisper'],
  ['a i s target tomorrow','ais target kumo',null,'Whisper'],
  ['kumo','tomorrow',null,'Vosk'],
  ['a i s target [unk] bilge kay u s o','ais target kumo spelled k-u-m-o',null,'Whisper'],
  ['tomorrow','kumo','TOMORROW','Conflict'],
  ['tomorrow','kumo','KUMO','Conflict']
]){
  test('AIS comparison '+vosk+' / '+whisper+' with extra '+extra,async t=>{
    const vessel=name=>({name,navigation:{position:{value:{latitude:0,longitude:1},timestamp:new Date().toISOString()}}})
    const testVessels={'urn:mrn:imo:mmsi:235014115':vessel('KUMO')}
    if(extra)testVessels['urn:mrn:imo:mmsi:123456789']=vessel(extra)
    const f=fixture(t,'how far away is '+whisper,{testVessels,speak:false})
    const result=await f.send('how far away is '+vosk)
    const row=f.read('/history')[0]
    assert.equal(row.recording.winner,winner)
    assert.equal(result.statusCode,extra?422:200)
    if(!extra){
      assert.match(result.message,/KUMO was/)
      assert.equal(row.aisStats.mmsi,'235014115')
    }
    assert.equal(f.writes.length,0)
  })
}

for(const [local,whisper,expected] of [
  ['how fast is [unk] doing','how fast is kumo going','7.4 knots'],
  ['how fast is a i s target [unk] blowing','how fast is ais target kumo going','7.4 knots'],
  ['what is tomorrow s course',"what is kumo's course",'27 degrees true'],
  ['what direction is [unk] going','what direction is kumo going','27 degrees true']
]){
  test('Whisper AIS motion query '+whisper,async t=>{
    const leaf=value=>({value,timestamp:new Date().toISOString()})
    const testVessels={'urn:mrn:imo:mmsi:235014115':{name:'KUMO',navigation:{
      speedOverGround:leaf(7.4*1852/3600),courseOverGroundTrue:leaf(27*Math.PI/180)}}}
    const f=fixture(t,whisper,{testVessels,speak:false})
    const result=await f.send(local)
    assert.equal(result.statusCode,200)
    assert.ok(result.message.includes(expected),result.message)
    assert.equal(f.read('/history')[0].recording.winner,'Whisper')
    assert.equal(f.calls.length,1)
  })
}

test('Fusion speaker disagreement never changes a zone or master volume',async t=>{
  const f=fixture(t,'turn up the tower speakers',{music:true,volume:true,fusionZones:true})
  const result=await f.send('turn up the bow speakers')
  assert.equal(result.statusCode,422)
  assert.equal(f.read('/history')[0].recording.winner,'Conflict')
  assert.equal(f.writes.length,0)
  assert.equal(f.calls.length,1)
})
