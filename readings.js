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
  'how fast is','how fast is the a i s target','going','what direction is','what course is','speed and course','what is the course of','what is the speed of','c o g','s o g',
  'salon temperature','saloon temperature','inside temperature','salon temp','outside temp',
  'what is the temperature in the salon','what is the temperature inside',
  'what is the outside temp','what is the salon temperature',
  'what is the closest a i s target','what is the nearest a i s vessel',
  'how far away is the a i s target','how far away is','how far is','spelled','spelt','where was','last reported','what is the last position of',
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
function ageText(seconds){
  const units=[[86400,'day'],[3600,'hour'],[60,'minute'],[1,'second']]
  const pieces=[]
  for(const [size,unit] of units){
    const count=Math.floor(seconds/size)
    if(count)pieces.push(count+' '+unit+(count===1?'':'s'))
    seconds%=size
    if(pieces.length===2)break
  }
  return pieces.join(' and ')||'0 seconds'
}
function targets(app,stats={},motion=false) {
  Object.assign(stats,{total:0,invalid:0,stale:0,recent:0,unnamed:0,oldestSeconds:0,uptime:Math.floor(process.uptime())})
  const own=app.getSelfPath('mmsi')
  const ownMmsi=String(own?.value??own??'')
  const vessels=app.getPath?.('vessels')||{}
  const list=[]
  for(const [id,v] of Object.entries(vessels)) {
    if(!v || id==='self'||id===app.selfId||'vessels.'+id===app.selfContext)continue
    const mmsi=String(v.mmsi?.value??v.mmsi??id.split('mmsi:')[1]??'')
    if(!/^[0-9]{9}$/.test(mmsi)||mmsi===ownMmsi||mmsi==='000000000')continue
    const leaf=v.navigation?.position
    stats.total++
    const point=position(leaf,Infinity)
    if(!point){stats.invalid++;if(!motion)continue}
    const ms=point?Math.max(0,Date.now()-Date.parse(leaf.timestamp)):0
    const age=Math.floor(ms/1000)
    stats.oldestSeconds=Math.max(stats.oldestSeconds,age)
    if(point&&ms>180000)stats.stale++
    else if(point)stats.recent++
    const raw=v.name?.value??v.name
    const name=typeof raw==='string'?raw.replace(/@/g,'').trim().slice(0,60):''
    if(!name)stats.unnamed++
    list.push({name,point,mmsi,navigation:v.navigation,spoken:spoken(name),age,ms,source:leaf?.$source||'unknown'})
  }
  return list
}
function nearbyNames(app,options) {
  if(options.actions?.[ais]===false)return []
  const own=position(app.getSelfPath('navigation.position'),30)
  if(!own)return []
  return [...new Set(targets(app).filter(t=>!options.aisThreeHours||t.ms<=10800000).sort((a,b)=>Number(a.ms>180000)-Number(b.ms>180000)||distance(own,a.point)-distance(own,b.point))
    .map(t=>t.spoken).filter(n=>n && n.length<=80 && !/^(hey|okay|hello|turn|switch|activate|engage|set|dim|lower|skip|play|pause|resume)( |$)/.test(n)))].slice(0,100)
}
const metric='(?:boat speed|speed over ground|speed|s o g|sog|course over ground|course|direction|c o g|cog)'
const metricOf=new RegExp('^('+metric+'(?: and '+metric+')?) (?:of|for) (.+)$')
const possessive=new RegExp("^(.+?)(?:['’]s| s)? ("+metric+"(?: and "+metric+")?)$")
function motionRequest(text,q){
  if(/^(?:play|turn|switch|set|activate|dim|lower|raise|skip|pause|resume|is|are|check) /.test(text))return null
  let name,kind
  const fast=text.match(/^how fast(?: and (?:in )?(?:what|which) direction)? is (.+?) (?:going|moving|travelling|traveling|sailing|doing)( and (?:in )?(?:what|which) direction)?$/)
  const direction=text.match(/^(?:what|which) (?:direction|way|course) is (.+?) (?:going|moving|travelling|traveling|sailing|on|steering|taking)$/)
  const of=q.match(metricOf)
  const owner=q.match(possessive)
  if(fast){name=fast[1];kind=fast[2]||text.startsWith('how fast and ')?'speed and course':'speed'}
  else if(direction){name=direction[1];kind='course'}
  else if(of){kind=of[1];name=of[2]}
  else if(owner&&(q!==text||/^(?:ais|a i s) target /.test(text)||/[’']s /.test(text))){name=owner[1];kind=owner[2]}
  else return null
  name=name.replace(/^(?:the )?(?:(?:a i s|ais) (?:target|boat|vessel|ship) )?/,'')
  if(!name||/^(?:my|our wind|our true wind|our apparent wind|our magnetic wind|our boat|our current|our speed and|our|us|we|boat|ship|vessel|this boat|the boat|wind|true wind|apparent wind|magnetic wind|current|ground|water|true|magnetic|speed and|course and|speed over ground and)$/.test(name))return null
  return {name,kind:kind.includes(' and ')?'speed-course':/speed|s ?o ?g/.test(kind)?'speed':'course'}
}
function motionAnswer(t,kind,options,stats){
  const parts=[]
  stats.reports=[]
  for(const field of kind.split('-')){
    const speed=field==='speed'
    const label=speed?'Speed over ground':'Course over ground'
    const leaf=t.navigation?.[speed?'speedOverGround':'courseOverGroundTrue']
    const value=leaf?.value
    if(!fresh(leaf,Infinity)||!Number.isFinite(value)||value<0||(!speed&&value>2*Math.PI)){
      parts.push(label+' unavailable.')
      continue
    }
    const ms=Math.max(0,Date.now()-Date.parse(leaf.timestamp))
    const age=Math.floor(ms/1000)
    stats.reports.push({field,age,source:leaf.$source||'unknown'})
    if(options.aisThreeHours&&ms>10800000){
      parts.push('No '+field+' update in the last 3 hours.')
      continue
    }
    const result=speed?(value*3600/1852).toFixed(1)+' knots':Math.round(value*180/Math.PI)%360+' degrees true'
    parts.push(label+' was '+result+', reported '+ageText(age)+' ago.')
  }
  return t.name+'. '+parts.join(' ')
}
function reading(app,text,options={}) {
  const q=text.replace(/^(?:what is|what's|whats|who is|which is) (?:the )?/,'')
  const closest=/^(?:closest|nearest) (?:a i s|ais) (?:target|boat|vessel|ship)$/.test(q)
  const location=text.match(/^(?:what is the last (?:reported )?position of (.+)|where was (.+) last reported)$/)
  const motion=!location&&!closest&&!text.startsWith('how far ')?motionRequest(text,q):null
  const named=motion?[text,motion.name]:location?[text,location[1]||location[2]]:text.match(/^how far (?:away )?is (?:the )?(?:(?:a i s|ais) (?:target|boat|vessel|ship) )?(.+)$/)
  if(closest||named) {
    const reply=answer=>({kind:'reading',instrument:ais,answer})
    if(options.actions?.[ais]===false)return reply('AIS queries disabled.')
    const own=position(app.getSelfPath('navigation.position'),30)
    if(!own&&!location&&!motion)return reply('Our position is unavailable or stale.')
    // Only collapse letters after an explicit spelling cue, or for a
    // complete run of standalone letters. Keep normal vessel names intact.
    const spelling=named?.[1].match(/(?:^| )(?:spelled|spelt) ([a-z](?:[ -]*[a-z]){1,29})$/i)
    const letters=spelling?.[1]??(named&&/^[a-z](?:[ -]+[a-z]){2,29}$/i.test(named[1])?named[1]:null)
    const wanted=named&&(letters?letters.replace(/[ -]/g,''):spoken(named[1]))
    const stats={query:motion?motion.kind:closest?'closest':location?'position':'distance'}
    const list=targets(app,stats,!!motion).filter(t=>closest?t.ms<=180000:wanted&&(letters?t.spoken.replace(/ /g,''):t.spoken)===wanted)
    stats.matches=list.length
    const warm=closest&&stats.uptime<(options.aisStartupMinutes??5)*60
    const report=answer=>({...reply((warm?'AIS data may still be filling in. ':'')+answer),aisStats:stats})
    if(motion&&!list.length)return report('No AIS target on file for '+wanted+'.')
    if(!list.length)return report(closest?'No AIS positions reported in the last 3 minutes.':
      'No valid AIS position on file for '+(letters?wanted:named[1])+'.')
    if(named&&list.length>1)return report('Multiple AIS targets have that name.')
    if(motion){
      const target=list[0]
      stats.mmsi=target.mmsi
      return {...report(motionAnswer(target,motion.kind,options,stats)),aisName:target.name}
    }
    if(own)for(const t of list)t.metres=distance(own,t.point)
    const t=list.sort((a,b)=>a.metres-b.metres)[0]
    Object.assign(stats,{mmsi:t.mmsi,source:t.source,age:t.age})
    const range=own?formatRange(t.metres):''
    const name=t.name||'MMSI '+t.mmsi
    const age=ageText(t.age)
    const result=report(closest?
      name+' is the closest reported vessel'+(warm?' so far':'')+', '+range+' away. Last reported '+age+' ago.':
      options.aisThreeHours&&t.ms>10800000?
      'No position update for '+name+' in the last 3 hours.':
      location?
      name+' was last reported '+age+' ago at '+Math.abs(t.point.latitude).toFixed(5)+' degrees '+(t.point.latitude<0?'south':'north')+
        ', '+Math.abs(t.point.longitude).toFixed(5)+' degrees '+(t.point.longitude<0?'west':'east')+'.':
      t.ms>180000?
      name+' was last reported '+age+' ago. That position is '+range+' from us now.':
      name+' was '+range+' away. Last reported '+age+' ago.')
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
