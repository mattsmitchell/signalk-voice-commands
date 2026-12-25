const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vocabulary = require('./vocabulary')
test('Marine vocabulary download, preview and permission separation',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'boaty-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const root={}
  for(const name of Object.keys(require('./spoken.json')))root[name.replace(/[^a-z0-9]+/gi,'_')]={switch:{state:{value:true}}}
  root.Navigation_Lights.switch.state.value=false
  root.Watermaker_Z_ion.switch.state.value=false
  root.Extra_Lamp={switch:{state:{value:false}}}
  root.NMEA_USB_Outlet={switch:{state:{value:false}}}
  const plugin=require('./index')({getDataDirPath:()=>dir,registerActionHandler(){},
    getSelfPath:key=>key==='electrical.czone'?root:undefined})
  const routes={}
  plugin.registerWithRouter({get:(key,fn)=>routes[key]=fn})
  const get=async(key,text)=>{
    let result
    await routes[key]({query:{text}},{json:data=>{result=data}})
    return result
  }
  plugin.start({})
  const pack=await get('/vocabulary')
  assert.equal(pack.schema,1)
  assert.ok(JSON.stringify(pack).length<65000)
  assert.ok(pack.phrases.every(s=>/^[a-z][a-z ']{0,119}$/.test(s)))
  for(const s of ['v h f','a i s','s s b operation','what music is playing','extra lamp','cerbo','radio','n m e a u s b outlet','turn on n m e a u s b outlet','turn off n m e a u s b outlet'])
    assert.ok(pack.phrases.includes(s),s)
  const ask=text=>get('/preview',text)
  for(const target of ['radio','stereo']){
    for(const prefix of ["what's","whats","what is","what’s","what s"]){
      const phrase=prefix+' on the '+target
      if(!["what’s","what s"].includes(prefix))assert.ok(pack.phrases.includes(phrase),phrase)
      assert.equal((await ask(phrase+'?')).kind,'music-reading',phrase)
    }
  }
  for(const [side,label] of [['left','Port'],['left side','Port'],['right','Stbd'],['right side','Stbd']]){
    assert.ok(pack.phrases.includes(side+' camera'))
    assert.match((await ask('is the '+side+' camera on')).answer,new RegExp(label+' Camera is on','i'))
    assert.ok(!(await ask('turn on the '+side+' camera')).slug)
  }
  for(const [command,phrases] of Object.entries(require('./nautical').readings)){
    const target=await ask(command)
    assert.ok(target.kind,command)
    for(const phrase of phrases){
      const result=await ask(phrase)
      assert.equal(result.answer,target.answer,phrase)
      assert.equal(result.kind,target.kind,phrase)
      assert.ok(pack.phrases.includes(phrase),phrase)
    }
  }
  const ssb=await ask('turn on s s b operation')
  assert.equal(ssb.kind,'switch')
  assert.equal(ssb.slug,'SSB_Operation')
  assert.match(ssb.answer,/Voice switching disabled/)
  assert.equal((await ask('turn off v h f')).slug,'VHF')
  for(const [phrase,expected] of Object.entries({
    'is the freezer on':'Freezer is on','is the refrigerator on':'Refrigerator is on',
    'is the v h f on':'VHF is on','is a i s on':'AIS is on','is the cerbo on':'Victron GX is on',
    'is navigation on':'Navigation is on','are nav lights on':'Navigation Lights are off',
    'is water maker on':'Water Maker is on. Watermaker Z ion is off'
  }))assert.ok((await ask(phrase)).answer.includes(expected),phrase)
  for(const s of ['what song is on stereo','what music is playing','what song is on the radio'])
    assert.equal((await ask(s)).kind,'music-reading')
  assert.notEqual((await ask('turn on water maker')).kind,'switch')
  plugin.stop()
  plugin.start({spokenNames:[{name:'Stereo',terms:'stereo | jukebox'}]})
  const next=await get('/vocabulary')
  assert.notEqual(next.revision,pack.revision)
  assert.ok(next.phrases.includes('jukebox'))
  assert.equal((await ask('is jukebox on')).kind,'circuit')
  assert.notEqual((await ask('turn on jukebox')).kind,'switch')
  plugin.stop()
})

test('only vocabulary and command audio are scoped to readwrite devices',()=>{
  const plugin=require('./index')({})
  const admin=[], device=[]
  plugin.registerWithRouter({
    get:path=>admin.push(path),
    access:level=>({get:(path,handler)=>device.push({level,path,handler}),post:(path,handler)=>device.push({level,path,handler})})
  })
  assert.deepEqual(device.map(({level,path})=>[level,path]),[['readwrite','/audio'],['readwrite','/vocabulary']])
  assert.ok(admin.includes('/overview') && admin.includes('/history') && admin.includes('/preview'))
  assert.ok(!admin.includes('/vocabulary'))
})

test('equipment side variants preserve custom terms and non-directional words',()=>{
  const {sideNames}=require('./nautical')
  assert.equal(sideNames('usb port | serial port | how much charge is left'),'usb port | serial port | how much charge is left')
  const devices=[{kind:'circuit',slug:'Stbd_Locker',name:'Stbd Locker',state:false}]
  assert.match(vocabulary.status('check right side locker',devices,{}).answer,/off/)
  assert.equal(vocabulary.status('check right side locker',devices,{spokenNames:[{name:'Stbd_Locker',terms:'locker'}]}),null)
})

test('pre-existing translations and pending reviews override new factory questions',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'upgrade-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const phrase='how cold is the beer fridge'
  for(const status of ['approved','pending','rejected']){
    const entry={id:'original',phrase,type:'phrase',command:'freezer temperature',status,enabled:true,feed:true}
    fs.writeFileSync(path.join(dir,'dictionary.json'),JSON.stringify({version:1,entries:[entry],stats:{},imported:[]}))
    const d=require('./dictionary').open(dir,{})
    assert.deepEqual(d.lookup(phrase),entry)
    assert.equal(d.snapshot().entries.filter(e=>e.phrase===phrase).length,1)
    assert.equal(d.options().dictionaryPhrases.includes(phrase),status==='approved')
  }
})
