const test=require('node:test')
const assert=require('node:assert/strict')
const {reading,nearbyNames}=require('./readings')
const {permission}=require('./controls')
const leaf=(value,age=0)=>({value,timestamp:new Date(Date.now()-age*1000).toISOString()})
const pos=(longitude,age)=>leaf({latitude:0,longitude},age)
const boat=(name,longitude,age)=>({name,navigation:{position:pos(longitude,age)}})
test('recent MMSI contacts, antimeridian, own vessel and ambiguity',()=>{
  const vessels={'urn:mrn:imo:mmsi:123456789':boat('Self',179.999),
    'urn:mrn:imo:mmsi:222222222':boat('Pico',-179.999),
    'urn:mrn:imo:mmsi:333333333':boat('Old',179.999,181),
    'urn:mrn:imo:mmsi:444444444':boat('Roam',179.9)}
  const app={getPath:()=>vessels,getSelfPath:k=>k==='mmsi'?'123456789':pos(179.999)}
  const query=q=>reading(app,q).answer
  assert.deepEqual(nearbyNames(app,{}),['pico','roam'])
  assert.match(query('what is the closest a i s target'),/Pico was 222 metres/)
  assert.match(query('how far away is pico'),/222 metres/)
  assert.match(query('how far away is the ais target roam'),/nautical miles/)
  assert.match(query('how far away is old'),/No recent/)
  vessels['urn:mrn:imo:mmsi:555555555']=boat('PICO',179)
  assert.match(query('how far away is pico'),/Multiple/)
  assert.deepEqual(nearbyNames(app,{actions:{'navigation.aisTargets':false}}),[])
  app.getSelfPath=()=>pos(0,31)
  assert.match(query('nearest ais vessel'),/stale/)
})
test('temperature paths, independent freezer, freshness and permissions',()=>{
  const app={getSelfPath:k=>({'environment.inside.refrigerator.temperature':leaf(284.22),
    'environment.outside.temperature':leaf(298.24),'environment.water.temperature':leaf(301.03),
    'monitor.temp':leaf(255.15)})[k]}
  assert.match(reading(app,'what is the temperature of the freezer').answer,/unavailable/)
  assert.match(reading(app,'how cold is the fridge').answer,/11.1/)
  assert.match(reading(app,'what is the outside temperature').answer,/25.1/)
  assert.match(reading(app,'water temperature').answer,/27.9/)
  const both=reading(app,'what are the fridge and freezer temperatures',{freezerPath:'monitor.temp'})
  assert.match(both.answer,/11.1.*-18.0/)
  assert.ok(permission(both,{actions:{'environment.inside.freezer.temperature':false}}))
  assert.match(reading({getSelfPath:()=>leaf(284,301)},'fridge temperature').answer,/stale/)
})
test('Sugar Shack salon sensor 102, freezer and outside shorthand',()=>{
  const app={getSelfPath:k=>leaf({'environment.inside.102.temperature':300.25,
    'environment.inside.freezer.temperature':255.15,'environment.outside.temperature':298.24}[k])}
  for(const phrase of ['salon temp','saloon temperature','what is the temperature in the salon','inside temperature'])
    assert.match(reading(app,phrase).answer,/Salon temperature is 27.1/)
  assert.match(reading(app,'what is the temperature of the freezer').answer,/-18.0/)
  assert.match(reading(app,'outside temp').answer,/25.1/)
})
test('AIS distances switch to nautical miles above half a mile',()=>{
  const {formatRange}=require('./readings')
  assert.equal(formatRange(925),'925 metres')
  assert.equal(formatRange(926),'926 metres')
  assert.equal(formatRange(927),'0.50 nautical miles')
  assert.equal(formatRange(1389),'0.75 nautical miles')
})

for(const text of ['what is the closest ais target','how far away is pickled catfish']){
  test('AIS names stay uppercase in history and are spoken as words for '+text,async t=>{
    const fs=require('node:fs')
    const dir=fs.mkdtempSync('/tmp/ais-speech-')
    let send,spoken
    const routes={}
    const plugin=require('./index')({
      getDataDirPath:()=>dir,
      registerActionHandler:(ctx,key,h)=>{send=v=>h(ctx,key,v)},
      getPath:()=>({'urn:mrn:imo:mmsi:222222222':boat('PICKLED CATFISH',0.001475,82)}),
      getSelfPath:k=>k==='navigation.position'?pos(0):undefined
    })
    plugin.registerWithRouter({get:(key,h)=>routes[key]=h})
    t.mock.method(global,'fetch',async(url,opt)=>{
      if(url.endsWith('/status'))return Response.json({busy:false})
      assert.ok(url.endsWith('/say'))
      spoken=JSON.parse(opt.body).text
      return Response.json({status:'ok'})
    })
    plugin.start({speak:true})
    t.after(()=>{plugin.stop();fs.rmSync(dir,{recursive:true,force:true})})
    const reply=send({id:'ais-speech',text})
    await new Promise(setImmediate)
    assert.match(reply.message,/PICKLED CATFISH was 164 metres/)
    assert.equal(spoken,reply.message.replace('PICKLED CATFISH','Pickled Catfish'))
    routes['/history']({},{json:rows=>assert.equal(rows[0].answer,reply.message)})
  })
}
