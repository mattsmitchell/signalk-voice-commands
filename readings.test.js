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
  assert.deepEqual(nearbyNames(app,{}),['pico','roam','old'])
  assert.match(query('what is the closest a i s target'),/Pico is the closest reported vessel.*222 metres/)
  assert.match(query('how far away is pico'),/222 metres/)
  assert.match(query('how far away is the ais target roam'),/nautical miles/)
  assert.match(query('how far away is old'),/last reported 3 minutes/)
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
    assert.match(reply.message,/PICKLED CATFISH .*164 metres/)
    assert.match(spoken,/Pickled Catfish .*one hundred sixty four metres away. Last reported one minute and twenty two seconds ago/)
    routes['/history']({},{json:rows=>assert.equal(rows[0].answer,reply.message)})
  })
}

test('retained named positions are independent of the closest target window',t=>{
  const now=Date.now()
  t.mock.method(Date,'now',()=>now)
  const vessels={'urn:mrn:imo:mmsi:261005676':boat('PICKLED CATFISH',0.001,14400),
    'urn:mrn:imo:mmsi:211766980':boat('NINA',0.002,142),
    'urn:mrn:imo:mmsi:512016000':boat('',0.005,22),
    'urn:mrn:imo:mmsi:222222222':boat('Broken',1,-500)}
  const app={getPath:()=>vessels,getSelfPath:k=>k==='navigation.position'?pos(0):undefined}
  const ask=(q,options={})=>reading(app,q,{aisStartupMinutes:0,...options})
  const q='how far away is a i s target pickled catfish'
  const nearest=ask('closest ais target')
  assert.match(nearest.answer,/^NINA is the closest reported vessel, 222 metres away. Last reported 2 minutes and 22 seconds ago/)
  assert.equal(nearest.aisStats.recent,2)
  assert.equal(nearest.aisStats.oldestSeconds,14400)
  assert.equal(nearest.aisStats.invalid,1)
  assert.equal(nearest.aisStats.unnamed,1)
  assert.match(ask(q).answer,/last reported 4 hours ago. That position is 111 metres from us now/)
  assert.match(ask(q,{aisThreeHours:true}).answer,/No position update for PICKLED CATFISH in the last 3 hours/)
  assert.match(ask('how far is broken').answer,/No valid AIS position/)
  assert.match(ask('how far is missing').answer,/No valid AIS position/)
  assert.deepEqual(nearbyNames(app,{aisThreeHours:true}),['nina'])
  for(const seconds of [180,181,10800,10801]){
    vessels['urn:mrn:imo:mmsi:261005676']=boat('PICKLED CATFISH',0.001,seconds)
    assert.equal(ask('nearest ais target').aisName,seconds<=180?'PICKLED CATFISH':'NINA')
    assert.equal(ask(q,{aisThreeHours:true}).answer.includes('No position update'),seconds>10800)
  }
  t.mock.method(process,'uptime',()=>13)
  assert.match(reading(app,'closest ais target').answer,/still be filling in/)
  t.mock.method(process,'uptime',()=>300)
  assert.doesNotMatch(reading(app,'closest ais target').answer,/still be filling in/)
})
test('spoken measurement formatting and individual MMSI digits',()=>{
  const {speechNumbers}=require('./speech-numbers')
  assert.equal(speechNumbers('57 metres, 1.54 nautical miles, 7.7 degrees, -2 degrees.'),
    'fifty seven metres, one point five four nautical miles, seven point seven degrees, minus two degrees.')
  assert.equal(speechNumbers('MMSI 512016000 was 164 metres away.'),
    'MMSI five one two zero one six zero zero zero was one hundred sixty four metres away.')
})
test('explicit last position includes hemispheres and age without requiring local GPS',()=>{
  const app={getSelfPath:()=>undefined,getPath:()=>({'urn:mrn:imo:mmsi:261005676':
    {name:'PICKLED CATFISH',navigation:{position:leaf({latitude:-35.25,longitude:174.3},14400)}}})}
  for(const q of ['what is the last position of pickled catfish','where was pickled catfish last reported']){
    assert.match(reading(app,q).answer,/4 hours ago at 35.25000 degrees south, 174.30000 degrees east/)
    assert.match(reading(app,q,{aisThreeHours:true}).answer,/No position update/)
    assert.match(reading(app,q,{actions:{'navigation.aisTargets':false}}).answer,/disabled/)
  }
})
test('explicit AIS spelling handles separated letters and rejects duplicate compact names',()=>{
  const vessels={'urn:mrn:imo:mmsi:235014115':boat('KUMO',1)}
  const app={getPath:()=>vessels,getSelfPath:k=>k==='navigation.position'?pos(0):undefined}
  for(const name of ['k-u-m-o','k u m o','kumo spelled k-u-m-o','kumo spelt k u m o','kumo spelled kumo']){
    assert.equal(reading(app,'how far away is '+name).aisName,'KUMO')
  }
  vessels['urn:mrn:imo:mmsi:123456789']=boat('KU MO',2)
  assert.match(reading(app,'how far is k-u-m-o').answer,/Multiple/)
})

test('AIS motion uses independent timestamps, zero values, permissions and retention',()=>{
  const navigation={position:pos(0.5),speedOverGround:leaf(0,3600),courseOverGroundTrue:leaf(0,14400)}
  const app={getSelfPath:()=>undefined,getPath:()=>({'urn:mrn:imo:mmsi:235014115':{name:'KUMO',navigation}})}
  const query=q=>reading(app,q)
  for(const phrase of ['what is the speed and course of kumo',"what is kumo's speed and course",'how fast and in what direction is kumo going']){
    assert.match(query(phrase).answer,/0.0 knots, reported 1 hour ago.*0 degrees true, reported 4 hours ago/)
  }
  for(const phrase of ['what course is kumo on','what is the cog of kumo','what is the c o g of a i s target kumo']){
    assert.match(query(phrase).answer,/0 degrees true/)
    assert.match(reading(app,phrase,{aisThreeHours:true}).answer,/No course update/)
    assert.match(reading(app,phrase,{actions:{'navigation.aisTargets':false}}).answer,/disabled/)
  }
  delete navigation.speedOverGround
  assert.match(query('how fast is kumo going').answer,/unavailable/)
  for(const phrase of ['what is the boat speed','what is our course','what is our wind speed','what is the wind direction','turn on fan speed','what is our speed and course','how fast is the boat going'])
    assert.equal(query(phrase),null,phrase)
})
