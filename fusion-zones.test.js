'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {interpret}=require('./interpret')
const {permission,musicBody}=require('./controls')
const fusion=require('./fusion-zones')
const opts={volume:true,music:true,fusionZones:true}
const ask=text=>interpret({getSelfPath:()=>undefined},text)
test('crank phrases use the existing master volume step and permissions',()=>{
  for(const text of ['crank it up','crank up the jams','crank up the tunes','crank up the music','crank the tunes up']){
    const row=ask(text)
    assert.equal(musicBody(row,{queue:'helm'}).command,'players/cmd/volume_up')
    assert.match(permission(row,{volume:false}),/disabled/)
  }
  assert.equal(ask('crank up the anchor'),null)
})
test('one Fusion path per zone, no all-zone or master fallback',async()=>{
  for(const slug of ['salon','cockpit','tower','bow']){
    for(const [phrase,target] of [['turn up the Z speakers',9],['turn down the Z speakers',7],['turn the Z speakers down',7],['turn up the Z speakers to volume ten',10],['turn down the Z speakers to volume 10',10],['set Z volume to zero',0]]){
      const row=ask(phrase.replace('Z',slug))
      const calls=[]
      const base='entertainment.fusion.helm.zones.'+slug
      const app={getSelfPath:k=>({value:k.endsWith('.online')?true:k===base+'.level'?8:k===base+'.limit'?24:null}),
        putSelfPath:(path,value,cb,source)=>{
          calls.push([path,value,source])
          cb({state:'COMPLETED',statusCode:200})
          return {state:'PENDING'}
        }}
      assert.equal(row.slug,slug)
      assert.equal(await fusion.send(app,row,opts,()=>true),'Request accepted')
      assert.deepEqual(calls,[[base+'.volume',target/24,'signalk-fusion-control']])
    }
  }
})
test('invalid zone requests and disabled permissions cannot change master volume',async()=>{
  for(const text of ['turn up the cockpit speakers to 25','set salon volume to ten percent','turn up the port speakers','turn up the cockpit and bow speakers','turn up the salon speakers down'])
    assert.equal(ask(text),null,text)
  const row=ask('turn up the cockpit speakers')
  for(const settings of [{volume:false},{fusionZones:false},{actions:{volume_up:false}}])
    assert.ok(permission(row,{...opts,...settings}))
  const app={getSelfPath:k=>({value:k.endsWith('.online')?true:10})}
  assert.match(await fusion.send(app,row,opts,()=>true),/limits/)
  assert.match(await fusion.send({getSelfPath:()=>null},row,opts,()=>true),/unavailable/)
})
test('timed voice command uses Fusion directly with duplicate protection and preview is dry',async t=>{
  const dir=fs.mkdtempSync('/tmp/voice-zones-')
  let put,preview,writes=0
  const plugin=require('./index')({getDataDirPath:()=>dir,
    registerActionHandler:(_,p,f)=>{put=f},
    getSelfPath:k=>({value:k.endsWith('.online')?true:k.endsWith('.limit')?24:6}),
    putSelfPath:(path,value,cb,source)=>{
      assert.equal(path,'entertainment.fusion.helm.zones.cockpit.volume')
      assert.equal(value,10/24)
      assert.equal(source,'signalk-fusion-control')
      writes++
      return {state:'COMPLETED',statusCode:200}
    }})
  plugin.registerWithRouter({get:(p,f)=>{if(p==='/preview')preview=f}})
  plugin.start(opts)
  t.after(()=>{plugin.stop();fs.rmSync(dir,{recursive:true,force:true})})
  const text='turn up the cockpit speakers to volume ten'
  await preview({query:{text}},{json:r=>assert.equal(r.value,10)})
  const send=(obj,cb)=>put('vessels.self','voice.command',obj,cb)
  assert.equal(send({text}).statusCode,400)
  assert.equal(writes,0)
  const request={text,id:'test-zone',issuedAt:new Date().toISOString()}
  const result=await new Promise(resolve=>assert.equal(send(request,resolve).statusCode,202))
  assert.equal(result.statusCode,200)
  send(request)
  assert.equal(writes,1)
})
