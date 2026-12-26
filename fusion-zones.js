'use strict'
const zones=['cockpit','salon','bow','tower']
const phrases=['crank it up','crank up the jams','crank up the music','crank up the tunes',
  'crank the tunes up','turn down the tunes','to volume ten',
  ...zones.flatMap(zone=>['turn up the '+zone+' speakers','turn down the '+zone+' speakers',
    'set the '+zone+' speakers to volume ten','turn the '+zone+' speakers up'])]

function parse(text,number){
  const match=text.match(/^(turn|set|crank)(?: (up|down))? (?:the )?(cockpit|salon|saloon|bow|tower) (?:speakers?|volume)(?: (up|down))?(?: to (?:volume |level )?(.+))?$/)
  if(!match)return null
  const [,verb,before,name,after,amount]=match
  const dir=before||after
  if((before&&after)||(verb==='set'&&dir)||(!dir&&!amount))return null
  const slug=name==='saloon'?'salon':name
  const value=amount?number(amount):undefined
  if(amount&&(!Number.isInteger(value)||value<0||value>24))return null
  return {kind:'music',slug,op:'volume_'+(amount?'set':dir),value,
    answer:amount?'Set '+slug+' speakers to level '+value:'Turn '+slug+' speakers '+dir+' one level'}
}

async function send(app,row,options,allowed){
  const instance=options.fusionInstance?.trim()||'helm'
  if(!/^[a-z][a-z0-9_-]*$/.test(instance)||!zones.includes(row.slug))return 'Invalid Fusion device or zone'
  const base='entertainment.fusion.'+instance
  const path=base+'.zones.'+row.slug
  const read=k=>app.getSelfPath(k)?.value
  const current=read(path+'.level')
  const limit=read(path+'.limit')
  const valid=n=>Number.isInteger(n)&&n>=0&&n<=24
  if(read(base+'.online')!==true||!valid(current)||!valid(limit))return 'Fusion zone unavailable'
  const target=row.op==='volume_set'?row.value:current+(row.op==='volume_up'?1:-1)
  if(!valid(target)||target>limit)return 'Outside Fusion zone limits (0 to '+limit+')'
  if(!allowed())return 'Cancelled'
  row.fromLevel=current
  row.toLevel=target
  if(target===current)return 'Request accepted'
  // Fusion Control registers the normalized single-zone path. Never write
  // the four-zone vector or fall back to Music Assistant master volume.
  let completion
  const reply=await app.putSelfPath(path+'.volume',target/24,update=>{
    if(update?.state==='COMPLETED')completion=update
  },'signalk-fusion-control')
  if(reply?.state==='COMPLETED'&&reply.statusCode===200)return 'Request accepted'
  if(reply?.state!=='PENDING')return String(reply?.message||'Fusion rejected volume request').slice(0,160)
  for(let i=0;i<40&&allowed();i++){
    if(completion)return completion.statusCode===200?'Request accepted':String(completion.message||'Fusion rejected volume request').slice(0,160)
    if(read(base+'.online')===true&&read(path+'.level')===target)return 'Request accepted'
    await new Promise(resolve=>setTimeout(resolve,100))
  }
  return 'Fusion level unconfirmed, no retry'
}
module.exports={parse,send,phrases}
