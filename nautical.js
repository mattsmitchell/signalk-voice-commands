'use strict'
// Expand only equipment labels known to have a vessel side. A USB port
// or a question about charge left should never acquire a direction.
function sideNames(terms) {
  const names=new Set(terms.split('|').map(x=>x.trim()))
  for(const name of [...names]){
    const match=name.match(/\b(port|stbd|starboard)\b/i)
    if(!match||/\b(?:usb|serial|network|ethernet|data|charging) port\b/i.test(name))continue
    const port=match[0].toLowerCase()==='port'
    const side=port?'left':'right'
    for(const word of [port?'port':'starboard',side,side+' side']){
      names.add(name.replace(/\b(?:port|starboard|stbd)\b(?: side)?/i,word))
    }
  }
  return [...names].join(' | ')
}

const readings={
  'wind speed':['how hard is it blowing','how hard is the wind blowing','how windy is it','how strong is the breeze','how much wind do we have','how much breeze do we have','true wind strength'],
  'wind direction':['where is the wind coming from','which direction is the wind coming from','where is the breeze coming from','true wind direction'],
  'apparent wind speed':['how strong is the apparent wind','apparent wind strength'],
  'water depth':['how deep is the water','how deep is it here','depth sounder reading','what does the depth sounder say'],
  'speed over ground':['speed across the ground','how fast are we moving over ground','s o g','what is our s o g'],
  'heading':['which way are we pointing','where is the bow pointing','which way is the boat pointing'],
  'battery status':['how much charge is left','how much juice is left','how much battery is left','how full are the house batteries','house bank state of charge','how much power do we have left'],
  'solar production':['what are the panels making','how much solar are we harvesting','how much power is coming from the sun','what are the solar panels putting out'],
  'water temperature':['how warm is the sea','how warm is the water','sea surface temperature','how cold is the ocean'],
  'outside temperature':['how warm is it outside','how cold is it outside','outside air temperature'],
  'salon temperature':['how hot is the salon','how warm is the saloon','how warm is it inside'],
  'refrigerator temperature':['how chilly is the beer fridge','how cold is the beer fridge','beer fridge temperature','how chilly is the fridge','how warm is the fridge'],
  'freezer temperature':['how chilly is the freezer','how warm is the freezer']
}
function expand(entries){
  const result=entries.map(e=>e.type==='equipment'?{...e,command:sideNames(e.command)}:e)
  const ids=new Set(result.map(e=>e.id))
  for(const [command,phrases] of Object.entries(readings))for(const phrase of phrases){
    const id='phrase:'+phrase
    if(!ids.has(id))result.push({id,type:'phrase',phrase,command,category:'Nautical questions',
      origin:'factory',enabled:true,status:'approved',feed:true})
  }
  return result
}
module.exports={expand,sideNames,readings}
