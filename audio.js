'use strict'
const {normalize}=require('./interpret')
const {wakeDefaults}=require('./vocabulary')
const MAX=400000
function check(ok){if(!ok)throw Error('Invalid audio transaction')}
async function unpack(req){
  const type=req.headers['content-type']||''
  const size=Number(req.headers['content-length'])
  check(/^multipart\/form-data; *boundary=[\w-]{8,80}$/i.test(type)&&size>44&&size<=MAX&&
    /^Bearer \S+$/i.test(req.headers.authorization||'')&&!req.headers.origin)
  let used=0
  const chunks=[]
  for await(const chunk of req){
    used+=chunk.length
    check(used<=size)
    chunks.push(chunk)
  }
  check(used===size)
  const form=await new Response(Buffer.concat(chunks),{headers:{'content-type':type}}).formData()
  const audio=form.get('audio'),json=form.get('command')
  check([...form.keys()].length===2&&audio?.type==='audio/wav'&&typeof json==='string'&&json.length<=6000)
  const wav=Buffer.from(await audio.arrayBuffer())
  check(wav.length>44&&wav.length<=384044&&wav.length%2===0&&
    wav.toString('latin1',0,4)==='RIFF'&&wav.readUInt32LE(4)===wav.length-8&&
    wav.toString('latin1',8,16)==='WAVEfmt '&&wav.readUInt32LE(16)===16&&
    wav.readUInt16LE(20)===1&&wav.readUInt16LE(22)===1&&wav.readUInt32LE(24)===16000&&
    wav.readUInt32LE(28)===32000&&wav.readUInt16LE(32)===2&&wav.readUInt16LE(34)===16&&
    wav.toString('latin1',36,40)==='data'&&wav.readUInt32LE(40)===wav.length-44)
  const {text,id,issuedAt,deviceId,decodeMs,revision,unsupported}=JSON.parse(json)
  check(typeof text==='string'&&text.trim()&&text.length<=180&&typeof deviceId==='string'&&
    deviceId.length>0&&deviceId.length<=100&&typeof id==='string'&&/^[\w-]{1,80}$/.test(id)&&
    typeof issuedAt==='string'&&Number.isInteger(decodeMs)&&decodeMs>=0&&decodeMs<60000)
  const age=Date.now()-Date.parse(issuedAt)
  check(age>=-5000&&age<=15000)
  const info={vosk:normalize(text),decodeMs,audioMs:(wav.length-44)/32}
  if(typeof revision==='string'&&/^[a-f0-9]{12}$/.test(revision))info.revision=revision
  if(Array.isArray(unsupported)&&unsupported.length<=100&&unsupported.every(w=>typeof w==='string'&&/^[a-z']{1,32}$/.test(w)))
    info.unsupported=unsupported
  return {wav,info,value:{id,deviceId,issuedAt,text}}
}
async function transcribe(wav,opts){
  const start=Date.now()
  const key=process.env.GROQ_API_KEY?.trim()
  if(!key)return {error:'Missing key'}
  const body=new FormData()
  body.append('file',new Blob([wav],{type:'audio/wav'}),'command.wav')
  body.append('model','whisper-large-v3-turbo')
  body.append('language','en')
  body.append('prompt','Marine voice commands. Bosun, CZone, VHF, AIS, solar, battery, wind, fridge, freezer.')
  try{
    const response=await fetch('https://api.groq.com/openai/v1/audio/transcriptions',{
      method:'POST',body,headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(6500)})
    if(!response.ok)return {error:'HTTP '+response.status}
    let text=normalize((await response.json()).text)
    const names=(opts.wakePhrases??wakeDefaults).split('\n').map(normalize).filter(Boolean)
    if(names.some(s=>/boson|boatswain/.test(s)))names.push('hey bosun','okay bosun','ok bosun','hello bosun')
    for(const name of names.sort((a,b)=>b.length-a.length)){
      if(text.startsWith(name+' ')){text=text.slice(name.length+1);break}
    }
    return text&&text.length<=180?{whisper:text,whisperMs:Date.now()-start}:{error:'No transcription'}
  }catch(e){return {error:e.name==='TimeoutError'?'Timeout':'Unavailable'}}
}
// Compare the actual operation and its arguments, excluding changing sensor values.
function signature(row){
  const {answer,dictionaryId,aisStats,...rest}=row
  if(aisStats?.mmsi)rest.target=aisStats.mmsi
  if(aisStats){rest.aisQuery=aisStats.query;if(!aisStats.mmsi)rest.aisMatches=aisStats.matches}
  // Ignore an optional spoken article only for explicit playlist comparisons.
  // Keep the original local title for actual searches.
  if(rest.kind==='selection'&&rest.playlist)rest.query=rest.query.replace(/^a (?=\S+ )/,'')
  return JSON.stringify(rest)
}
module.exports={unpack,transcribe,signature}
