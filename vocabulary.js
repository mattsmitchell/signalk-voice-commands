const {sideNames}=require('./nautical')
const seed = require('./spoken.json')
const { questions } = require('./questions')
const { cleanName, spellAcronyms } = require('./equipment-names')
const key = s => s.toLowerCase().replace(/[^a-z0-9]/g,"")
const words = s => s.toLowerCase().replace(/[^a-z' ]/g,' ').trim().replace(/ +/g,' ')
const defaults = [...new Set([...questions.flat(), ...`what music is playing
what song is playing
what is playing
what song is on the radio
what's on the radio
what's on the stereo
whats on the radio
whats on the stereo
what is on the radio
what is on the stereo
what song is on stereo
what song is on the stereo
what is playing on helm
who is playing
who sings this song
what album is this
what artist is this
is music playing
what is the music volume
skip this song
next track
previous song
pause music
resume music
turn up the volume
turn down the stereo
louder
quieter
set the volume to thirty percent
turn on the salon lights
turn off the salon lights
dim salon lights to fifty percent
lower the salon lights to twenty percent
activate day cruising mode
activate night cruising mode
activate anchored mode
activate sleep mode
are the lights on
which lights are on
is the stereo on
is the v h f on
is the a i s on
is s s b operation on
is the water maker on
what is the status of the freezer
what is the refrigerator temperature
how cold is the freezer
what is the port alternator producing
what is the starboard alternator producing
what is the water depth
what is the apparent wind speed
what is the wind direction
what is our heading
what is the water temperature
what is the freezer temperature
what are the fridge and freezer temperatures
what song is playing on the radio
what is playing on the stereo
what is playing on the radio
turn up the music
turn down the volume
set the volume to fifty percent
play music
pause the music
resume the music
switch on
switch off
engage mode
windlass
bilge pump
solar production
what is the current
what is the voltage
what is the status
what is the brightness
check the c zone
check the sea zone
see zone
c zone
port alternator
starboard alternator
inverter charger status
battery voltage
solar panels
power summary
what is the state of the batteries
what is the wind speed and direction
what is the battery status and solar production
zero one two three four five six seven eight nine ten eleven
twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen
twenty thirty forty fifty sixty seventy eighty ninety one hundred percent`.split('\n')].map(words).filter(Boolean))]
function catalogue(devices,options) {
  const edits = new Map((options.spokenNames || []).map(r=>[r.name,r.terms]))
  const rows = Object.entries(seed).map(([name,terms])=>({name,terms:edits.get(name)??sideNames(terms)}))
  for(const d of devices) {
    if(rows.some(r=>key(r.name)===key(d.slug))) continue
    const name=d.slug
    rows.push({name,terms:edits.get(name)??sideNames(words(name.replace(/([a-z])([A-Z])/g,'$1 $2')))})
  }
  return rows
}
const wakeDefaults=['hey','okay','hello'].flatMap(p=>['boatswain','boson','sugar shack'].map(n=>p+' '+n)).join('\n')
function pack(devices,options,names=[],extras=[]) {
  const wake=[...new Set((options.wakePhrases??wakeDefaults).split('\n').map(words).filter(Boolean))]
  if(!wake.length||wake.length>30||wake.some(x=>!/^[a-z][a-z ']{1,59}$/.test(x)))return {error:'Use 1 to 30 spoken wake phrases.'}
  const phrases = new Set(require('./fusion-zones').phrases)
  for(const row of catalogue(devices,options)) {
    for(const term of row.terms.split('|')) phrases.add(words(term))
  }
  for(const phrase of (options.voicePhrases??defaults.join('\n')).split('\n')) phrases.add(words(phrase))
  for(const item of require('./readings').phrases) phrases.add(item)
  for(const item of require('./bosun').forecastPhrases) phrases.add(words(item))
  phrases.delete('')
  // Exact spelled equipment names also help the speech grammar recognise commands
  // for discovered acronyms that were absent from the static marine vocabulary.
  const acronymPhrases = []
  for (const d of devices) {
    const label = d.name || cleanName(d.slug)
    const plain = words(label)
    const spelled = words(spellAcronyms(label))
    if (!spelled || spelled === plain) continue
    acronymPhrases.push(spelled)
    if (d.kind === 'circuit') acronymPhrases.push('turn on '+spelled, 'turn off '+spelled)
  }
  for(const phrase of options.dictionaryPhrases||[]){
    if(/^[a-z][a-z ']{0,119}$/.test(phrase))phrases.add(phrase)
  }
  const excluded=new Set(options.excludedPhrases||[])
  for(const phrase of excluded)phrases.delete(phrase)
  let size=Buffer.byteLength(JSON.stringify([...phrases]))
  const spokenEquipment=acronymPhrases.filter(name=>/^[a-z][a-z ']{0,119}$/.test(name))
  for(const name of [...spokenEquipment,...names,...extras]){
    if(excluded.has(name)||phrases.has(name))continue
    if(phrases.size>=1800 || size+name.length+3>62000)break
    phrases.add(name)
    size+=name.length+3
  }
  const list=[...phrases].sort()
  const revision=require('node:crypto').createHash('sha256').update(JSON.stringify([list,wake])).digest('hex').slice(0,12)
  const result={schema:1,revision,phrases:list,wake,aisCount:names.filter(n=>phrases.has(n)).length}
  if(!list.length || list.length>1800 || list.some(s=>!/^[a-z][a-z ']{0,119}$/.test(s)) || Buffer.byteLength(JSON.stringify(result))>65000)
    return {error:'Use 1–1800 spoken phrases, up to 120 characters each and 65 KB total.'}
  return result
}
function status(text,devices,options) {
  const match=text.match(/^(?:(?:is|are|his) (?:the )?(.+?) (?:on|off)|(?:what is the status of|check) (?:the )?(.+))$/)
  if(!match)return null
  const query=key(match[1]||match[2])
  if(!query)return null
  const rows=catalogue(devices,options)
  const keys=new Set(rows.filter(r=>r.terms.split('|').some(t=>key(t)===query)).map(r=>key(r.name)))
  if(query==='watermaker')keys.add('watermakerzion')
  if(!keys.size)return null
  keys.add(query)
  const hits=devices.filter(d=>d.kind==='circuit' && keys.has(key(d.slug)))
  if(!hits.length)return null
  return {kind:'circuit',answer:hits.map(d=>{
    const name=({'100lfridge':'Freezer','200lfridge':'Refrigerator'})[key(d.slug)]||d.name
    return name+(typeof d.state!=='boolean'?' status unavailable':(/lights$/i.test(name)?' are ':' is ')+(d.state?'on':'off'))+'.'
  }).join(' ')}
}
module.exports={wakeDefaults,catalogue,pack,status,defaults,key}
