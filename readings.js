'use strict'
const ais = 'navigation.aisTargets'
const temps = {
  salon:'environment.inside.102.temperature',
  refrigerator:'environment.inside.refrigerator.temperature',
  freezer:'environment.inside.freezer.temperature',
  outside:'environment.outside.temperature',
  water:'environment.water.temperature',
}
const instruments = [
  {id:ais,name:'Nearby AIS vessels',detail:'navigation.position'},
  ...['refrigerator','freezer','outside','salon'].map(name=>({
    id:temps[name],name:name+' temperature',detail:temps[name]
  }))
]
const phrases = [
  'salon temperature','saloon temperature','inside temperature','salon temp','outside temp',
  'what is the temperature in the salon','what is the temperature inside',
  'what is the outside temp','what is the salon temperature',
  'what is the closest a i s target','what is the nearest a i s vessel',
  'how far away is the a i s target','how far away is','how far is',
  'what is the temperature of the freezer','what is the temperature of the refrigerator',
  'what is the outside temperature','what is the temperature outside',
  'what is the temperature of the water','what is the fridge temperature',
  'what are the fridge and freezer temperatures','how cold is the fridge'
]
function fresh(leaf,seconds) {
  const age=Date.now()-Date.parse(leaf?.timestamp)
  return age>=-5000 && age<=seconds*1000
}
function position(leaf,seconds) {
  const p=leaf?.value
  return fresh(leaf,seconds) && Number.isFinite(p?.latitude) && Math.abs(p.latitude)<=90 &&
    Number.isFinite(p.longitude) && Math.abs(p.longitude)<=180 ? p : null
}
function formatRange(metres) {
  return metres <= 926 ? Math.round(metres)+' metres' : (metres/1852).toFixed(2)+' nautical miles'
}
function distance(a,b) {
  const rad=Math.PI/180
  const h=Math.sin((a.latitude-b.latitude)*rad/2)**2+
    Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin((a.longitude-b.longitude)*rad/2)**2
  return 12742000*Math.asin(Math.sqrt(Math.min(1,h)))
}
function spoken(name) {
  const digits='zero one two three four five six seven eight nine'.split(' ')
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/[0-9]/g,d=>' '+digits[d]+' ').replace(/[^a-z]+/g,' ').trim()
}
function targets(app) {
  const own=app.getSelfPath('mmsi')
  const ownMmsi=String(own?.value??own??'')
  const vessels=app.getPath?.('vessels')||{}
  const list=[]
  for(const [id,v] of Object.entries(vessels)) {
    if(!v || id==='self'||id===app.selfId||'vessels.'+id===app.selfContext)continue
    const mmsi=String(v.mmsi?.value??v.mmsi??id.split('mmsi:')[1]??'')
    if(!/^[0-9]{9}$/.test(mmsi)||mmsi===ownMmsi||mmsi==='000000000')continue
    const leaf=v.navigation?.position
    const point=position(leaf,180)
    if(!point)continue
    const raw=v.name?.value??v.name
    const name=typeof raw==='string'?raw.replace(/@/g,'').trim().slice(0,60):''
    list.push({name,point,mmsi,spoken:spoken(name),age:Math.max(0,Math.round((Date.now()-Date.parse(leaf.timestamp))/1000))})
  }
  return list
}
function nearbyNames(app,options) {
  if(options.actions?.[ais]===false)return []
  const own=position(app.getSelfPath('navigation.position'),30)
  if(!own)return []
  return [...new Set(targets(app).sort((a,b)=>distance(own,a.point)-distance(own,b.point))
    .map(t=>t.spoken).filter(n=>n && n.length<=80 && !/^(hey|okay|hello|turn|switch|activate|engage|set|dim|lower|skip|play|pause|resume)( |$)/.test(n)))].slice(0,100)
}
function reading(app,text,options={}) {
  const q=text.replace(/^(?:what is|what's|whats|who is|which is) (?:the )?/,'')
  const closest=/^(?:closest|nearest) (?:a i s|ais) (?:target|boat|vessel|ship)$/.test(q)
  const named=text.match(/^how far (?:away )?is (?:the )?(?:(?:a i s|ais) (?:target|boat|vessel|ship) )?(.+)$/)
  if(closest||named) {
    const reply=answer=>({kind:'reading',instrument:ais,answer})
    if(options.actions?.[ais]===false)return reply('AIS queries disabled.')
    const own=position(app.getSelfPath('navigation.position'),30)
    if(!own)return reply('Our position is unavailable or stale.')
    const wanted=named && spoken(named[1])
    const list=targets(app).filter(t=>closest||(wanted&&t.spoken===wanted))
    if(!list.length)return reply(closest?'No recent AIS targets.':'No recent AIS target with that name.')
    if(named&&list.length>1)return reply('Multiple AIS targets have that name.')
    for(const t of list)t.metres=distance(own,t.point)
    const t=list.sort((a,b)=>a.metres-b.metres)[0]
    const range=formatRange(t.metres)
    const result=reply((closest?'Closest reported target, ':'')+(t.name||'MMSI '+t.mmsi)+' was '+range+' away. Position reported '+t.age+' seconds ago.')
    if(t.name)result.aisName=t.name
    return result
  }
  const phrase=q.replace(/\btemp\b/g,'temperature').replace(/\b(?:saloon|inside)\b/g,'salon')
    .replace(/^temperature in (?:the )?salon$/,'salon temperature').replace(/\bfridge\b/g,'refrigerator').replace(/\bsea\b/g,'water')
  const match=phrase.match(/^(?:temperature (?:of )?(?:the )?|how cold is (?:the )?)(refrigerator|freezer|outside|water|salon)$/)||
    phrase.match(/^(refrigerator|freezer|outside|water|salon) temperature$/)
  const both=/^(?:what are (?:the )?)?(?:refrigerator and freezer|freezer and refrigerator) temperatures$/.test(phrase)
  if(!match&&!both)return null
  const keys=both?['refrigerator','freezer']:[match[1]]
  const answer=keys.map(k=>{
    const path=k==='freezer'&&options.freezerPath?.trim()||temps[k]
    const leaf=app.getSelfPath(path)
    const label=k[0].toUpperCase()+k.slice(1)
    return fresh(leaf,k==='water'?15:300)&&Number.isFinite(leaf?.value)&&leaf.value>0?
      label+' temperature is '+(leaf.value-273.15).toFixed(1)+' degrees Celsius.':label+' temperature unavailable or stale.'
  }).join(' ')
  return {kind:'reading',answer,instruments:keys.map(k=>temps[k])}
}
module.exports={formatRange,reading,nearbyNames,phrases,instruments}
