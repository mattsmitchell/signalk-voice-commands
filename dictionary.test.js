const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {randomUUID}=require('node:crypto')
function setup(t,options={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dictionary-'))
  const routes={},post={}
  let put
  const plugin=require('./index')({getDataDirPath:()=>dir,registerActionHandler:(_,p,fn)=>put=fn,
    getSelfPath:k=>k==='electrical.czone'?{Salon_Lights:{switch:{state:{value:true}}}}:undefined})
  plugin.registerWithRouter({get:(p,f)=>routes[p]=f,post:(p,f)=>post[p]=f})
  plugin.start(options)
  t.after(()=>{plugin.stop();fs.rmSync(dir,{recursive:true,force:true})})
  function get(p='/dictionary'){
    let result
    routes[p]({},{json:v=>result=v})
    return result
  }
  function change(body){
    let result
    post['/dictionary']({body:{revision:get().revision,...body},headers:{'x-voice-editor':'1'}},
      {json:v=>result=v,status(){return this}})
    return result
  }
  const send=(text,deviceId='tablet',id=randomUUID())=>put('vessels.self','voice.command',
    {id,deviceId,text,issuedAt:new Date().toISOString()})
  return {get,send,change,restart(){plugin.stop();plugin.start(options)}}
}
test('422 suggests once, approval never replays, duplicate stays rejected, usage persists',async t=>{
  const speech=[]
  t.mock.method(global,'fetch',async(url,o)=>{
    if(url.endsWith('/say'))speech.push(JSON.parse(o.body).text)
    return {ok:true,json:async()=>({busy:false,status:'ok'})}
  })
  const {get,send,change,restart}=setup(t,{speak:true})
  const phrase='how much so are we making'
  const id=randomUUID()
  assert.equal(send(phrase,'tablet',id).statusCode,422)
  send(phrase)
  await new Promise(setImmediate)
  assert.equal(speech.length,1)
  assert.match(speech[0],/solar production/i)
  const pending=get().entries.filter(e=>e.status==='pending')
  assert.equal(pending.length,1)
  assert.equal(change({...pending[0],op:'save',enabled:true,status:'approved'}).pending,0)
  assert.equal(send(phrase,'tablet',id).statusCode,422)
  assert.equal(speech.length,1)
  assert.equal(send(phrase).statusCode,200)
  await new Promise(setImmediate)
  restart()
  assert.equal(get().entries.find(e=>e.phrase===phrase).useCount,1)
  assert.ok(!get('/vocabulary').phrases.includes(phrase))
})
test('factory disable survives upgrade, reset and undo, stale edits rejected',t=>{
  const {get,send,change,restart}=setup(t)
  const {entries,revision}=get()
  const e=entries.find(e=>e.phrase==='solar output')
  change({...e,op:'save',enabled:false})
  assert.ok(change({op:'undo',revision}).error)
  restart()
  assert.equal(send(e.phrase).statusCode,422)
  assert.ok(!get('/vocabulary').phrases.includes(e.phrase))
  change({op:'reset',id:e.id})
  assert.equal(send(e.phrase).statusCode,200)
  change({op:'undo'})
  assert.equal(send(e.phrase).statusCode,422)
})
test('migration keeps status names separate and deleted user aliases stay deleted',t=>{
  const {get,send,change,restart}=setup(t,{aliases:[{phrase:'bank report',command:'battery status'}],
    spokenNames:[{name:'Salon Lights',terms:'chandelier'}]})
  assert.equal(send('bank report').statusCode,200)
  assert.equal(send('is chandelier on').statusCode,200)
  assert.equal(send('turn on chandelier').statusCode,422)
  change({op:'delete',id:get().entries.find(e=>e.phrase==='bank report').id})
  restart()
  assert.equal(send('bank report').statusCode,422)
})
test('same reported device correction, rejection, vocabulary revision and exact action grants',t=>{
  const {get,send,change,restart}=setup(t)
  const phrase='how much juice are we making'
  send(phrase)
  send('how much solar are we making','other')
  assert.equal(get().pending,0)
  send('how much solar are we making')
  assert.equal(get().pending,1)
  const e=get().entries.find(e=>e.phrase===phrase)
  change({...e,op:'save',status:'rejected'})
  restart()
  send(phrase)
  assert.equal(get().pending,0)
  const before=get('/vocabulary').revision
  const request={op:'save',phrase:'salon bright please captain',command:'turn on salon lights',enabled:true,status:'approved',feed:true}
  assert.match(change(request).error,/Confirm/)
  assert.ok(!change({...request,confirmAction:true}).error)
  assert.notEqual(get('/vocabulary').revision,before)
  assert.equal(send(request.phrase).statusCode,403)
})
test('Spotify gets fifteen seconds and playback keeps forty five',async()=>{
  const calls=[]
  await require('./bosun').create(async(cmd,args,timeout)=>{
    calls.push(timeout)
    return cmd==='music/search'?{playlists:[{name:'Country Christmas',uri:'spotify--x://playlist/1'}]}:null
  }).play({query:'country christmas',spotify:true},{spotifySearch:true,queue:'helm'},()=>true)
  assert.deepEqual(calls,[15000,45000])
})
test('imports are pending and bulk approvals only permit known reading targets',t=>{
  const {get,change,send}=setup(t)
  const entries=['solar production','turn on salon lights'].map((command,i)=>({
    type:'phrase',phrase:['sunshine report','more lights'][i],command,origin:'user',status:'approved',enabled:true}))
  assert.equal(change({op:'import',entries}).pending,2)
  const ids=get().entries.filter(e=>e.status==='pending').map(e=>e.id)
  assert.equal(send('more lights').statusCode,422)
  assert.ok(change({op:'approveQuestions',ids}).error)
  assert.equal(get().pending,2)
  assert.equal(change({op:'approveQuestions',ids:ids.slice(0,1)}).pending,1)
  assert.equal(send('sunshine report').statusCode,200)
  assert.equal(send('more lights').statusCode,422)
})
test('recognition opt-out, dictionary learning disabled and no remapping questions to controls',t=>{
  const {get,change,send}=setup(t,{learning:false})
  send('how much so are we making')
  assert.equal(get().pending,0)
  const entry={op:'save',phrase:'how deep is it',command:'water depth',enabled:true,status:'approved',feed:false}
  assert.ok(!change(entry).error)
  assert.equal(send(entry.phrase).statusCode,200)
  assert.ok(!get('/vocabulary').phrases.includes(entry.phrase))
  assert.ok(change({...entry,phrase:'wind speed',command:'turn on salon lights',confirmAction:true}).error)
})
