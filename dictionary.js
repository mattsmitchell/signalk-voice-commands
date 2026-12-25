'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {normalize}=require('./interpret')
const {suggest,questions}=require('./questions')
const defaults=require('./nautical').expand(require('./dictionary-defaults.json').entries)
const factory=new Map(defaults.map(e=>[e.id,e]))
const active=e=>e.enabled && e.status==='approved'
const key=e=>e.type+':'+normalize(e.phrase)
const stamp=()=>new Date().toISOString()
function check(ok,message){if(!ok)throw Error(message)}
function similar(a,b){
  if(!a||a===b||/\b(no|not|never|cancel|don't|stop|on|off)\b/.test(a))return false
  const x=a.split(' '), y=b.split(' ')
  return x.length>=3 && x.length===y.length && x.filter((w,i)=>w!==y[i]).length===1
}
function open(dir,opts){
  const file=path.join(dir,'dictionary.json'),backup=path.join(dir,'dictionary.backup.json')
  const write=(name,data)=>{
    fs.writeFileSync(name+'.tmp',JSON.stringify(data,null,2),{mode:0o600,flush:true})
    fs.renameSync(name+'.tmp',name)
  }
  const read=name=>{
    const value=JSON.parse(fs.readFileSync(name,'utf8'))
    check(value.version===1 && Array.isArray(value.entries),'Invalid dictionary')
    return value
  }
  let data=fs.existsSync(file)?read(file):{version:1,entries:[],stats:{},imported:[]}
  // Remember each migration, including deleted aliases, across plugin upgrades.
  let dirty=false
  for(const [type,list] of [['phrase',opts.aliases||[]],['equipment',opts.spokenNames||[]]]){
    for(const item of list){
      const phrase=item.phrase??item.name,command=item.command??item.terms
      if(typeof phrase!=='string'||typeof command!=='string')continue
      const token=JSON.stringify([type,phrase,command])
      if(data.imported.includes(token))continue
      data.imported.push(token)
      dirty=true
      const base=defaults.find(e=>key(e)===key({type,phrase}))
      if(data.entries.some(e=>key(e)===key({type,phrase}) && !e.legacy))continue
      data.entries.push({type,phrase,command,id:base?.id||randomUUID(),category:base?.category||'Imported',
        legacy:true,origin:'user',status:'approved',enabled:true,feed:true,created:stamp()})
    }
  }
  if(dirty||!fs.existsSync(file))write(file,data)
  let entries,byPhrase,revision=randomUUID(),timer
  function rebuild(){
    const all=new Map(factory)
    // Existing custom, rejected and pending entries take priority over newly shipped phrases.
    for(const e of data.entries)if(e.type==='phrase')all.delete('phrase:'+normalize(e.phrase))
    for(const e of data.entries)all.set(e.id,e)
    entries=[...all.values()]
    byPhrase=new Map()
    for(const e of entries.filter(e=>e.type==='phrase')){
      const k=normalize(e.phrase)
      byPhrase.set(k,byPhrase.has(k)?{status:'conflict'}:e)
    }
  }
  rebuild()
  function snapshot(){
    return {version:1,revision,entries:entries.map(e=>({...e,...data.stats[e.id],factory:factory.has(e.id)})),
      questions:questions.map(([key])=>key),pending:entries.filter(e=>e.status==='pending').length,undo:fs.existsSync(backup)}
  }
  function options(){
    return {...opts,aliases:entries.filter(e=>active(e)&&e.legacy&&e.type==='phrase'),
      spokenNames:entries.filter(e=>e.type==='equipment').map(e=>({name:e.phrase,terms:active(e)?e.command:''})),
      dictionaryPhrases:entries.filter(e=>e.type==='phrase'&&active(e)&&e.feed).map(e=>normalize(e.phrase)),
      excludedPhrases:entries.filter(e=>e.type==='phrase'&&!active(e)).map(e=>normalize(e.phrase))}
  }
  function commit(next,manual){
    const old=data
    data=next
    try{
      rebuild()
      if(manual)write(backup,old)
      write(file,next)
      revision=randomUUID()
    }catch(err){data=old;rebuild();throw err}
  }
  function change(req,parse,validate){
    check(req.revision===revision,'Dictionary changed. Refresh before saving.')
    const next=structuredClone(data)
    const old=entries.find(e=>e.id===req.id)
    if(req.op==='import'){
      check(Array.isArray(req.entries)&&req.entries.length<=2000,'Choose a dictionary export.')
      const known=new Set(entries.map(key))
      const incoming=[]
      for(const row of req.entries){
        if(row.type!=='phrase'||row.origin==='factory'||!active(row))continue
        check(typeof row.phrase==='string'&&typeof row.command==='string'&&normalize(row.phrase)&&
          row.phrase.length<=180&&row.command.length<=180&&row.command.trim(),'Invalid translation')
        if(known.has(key(row)))continue
        known.add(key(row))
        incoming.push({id:randomUUID(),type:'phrase',phrase:row.phrase,command:row.command,
          origin:'user',category:'Imported',created:stamp(),enabled:false,feed:false,status:'pending'})
      }
      check(incoming.length,'No new active custom phrases in that export.')
      check(incoming.length+entries.filter(e=>e.status==='pending').length<=100,'Review pending entries first. Limit 100.')
      commit({...next,entries:next.entries.concat(incoming)},true)
      return
    }
    if(req.op==='approveQuestions'){
      check(Array.isArray(req.ids)&&req.ids.length,'Select pending questions first.')
      for(const id of req.ids){
        const e=next.entries.find(row=>row.id===id)
        check(e?.status==='pending'&&e.type==='phrase'&&questions.some(([key])=>key===e.command),'Review nonstandard commands individually.')
        const target=parse(e.command)
        check(target&&['reading','solar','battery','measure','summary','instrument','batteries'].includes(target.kind),'Review this command separately.')
        e.enabled=true
        e.status='approved'
        e.binding=JSON.stringify([target.kind,target.slug,target.op,target.value,target.query])
      }
      commit(next,true)
      return
    }
    if(req.op==='undo'){
      const prior=read(backup)
      // Preserve pending suggestions collected after the last edit.
      for(const e of next.entries)if(e.status==='pending'&&e.origin==='learned'&&!prior.entries.some(p=>key(p)===key(e))&&!factory.has(e.id))prior.entries.push(e)
      commit(prior,true)
      return
    }
    if(req.op==='delete'||req.op==='reset'){
      check(old && (req.op==='reset')===factory.has(old.id),'Use reset for a built-in entry.')
      next.entries=next.entries.filter(e=>e.id!==old.id)
      delete next.stats[old.id]
    }else{
      check(req.op==='save'&&(!req.id||old),'Unknown dictionary operation')
      const e={...old,id:old?.id||randomUUID(),type:old?.type||req.type||'phrase',
        created:old?.created||stamp(),origin:old?.origin==='learned'?'learned':'user',
        category:old?.category||'Custom',phrase:String(req.phrase||'').trim(),
        command:String(req.command||'').trim(),enabled:req.enabled===true,
        status:req.status,feed:req.feed===true}
      check(['phrase','equipment'].includes(e.type)&&['pending','approved','rejected'].includes(e.status),'Invalid type or status')
      check(normalize(e.phrase)&&e.phrase.length<=180 && e.command.length>0 && e.command.length<=(e.type==='equipment'?1000:180),'Check phrase and command lengths.')
      check(e.type!=='phrase'||!e.feed||/^[a-z][a-z ']{0,119}$/.test(normalize(e.phrase))||old?.legacy,'Use letters, spaces and apostrophes for recognition or uncheck the vocabulary option.')
      check(!old||(!factory.has(e.id)&&!old.legacy)||e.phrase===old.phrase,'Built-in or imported names are fixed.')
      check(!entries.some(p=>p.id!==e.id&&key(p)===key(e)),'Phrase already exists. Edit its existing entry.')
      if(e.type==='phrase' && active(e)){
        const target=parse(normalize(e.command))
        check(target && !['probe','misheard','notice','clarification'].includes(target.kind) || old?.legacy,'Use a recognised command. Test its wording in Preview.')
        if(old?.legacy && old.command!==e.command){
          check(req.confirmAction===true,'Confirm changes to an imported alias because it may also name equipment.')
          if(target)delete e.legacy
        }
        if(!e.legacy && target){
          const action=['switch','mode-action','skip','music','selection'].includes(target.kind)
          check(!action||req.confirmAction===true,'Confirm this equipment or music action explicitly.')
          const source=parse(normalize(e.phrase))
          check(!action||(!factory.has(e.id)&&(!source||source.kind==='selection'&&target.kind==='selection')),'An existing command cannot be reassigned to an action.')
          e.binding=JSON.stringify([target.kind,target.slug,target.op,target.value,target.query])
        }
      }
      if(old?.legacy&&old.command!==e.command&&!e.enabled)throw Error('Edit an imported alias while enabled.')
      next.entries=next.entries.filter(p=>p.id!==e.id).concat(e)
    }
    const prev=data
    try{data=next;rebuild();validate(options())}finally{data=prev;rebuild()}
    commit(next,true)
  }
  function observe(text,correction,ai){
    const existing=byPhrase.get(text)
    if(existing)return existing.status==='pending'?existing:null
    const command=correction||suggest(text)
    if(!command||entries.filter(e=>e.status==='pending').length>=100)return null
    const e={id:randomUUID(),type:'phrase',phrase:text,command,category:'Suggestions',
      status:'pending',enabled:false,feed:false,origin:'learned',created:stamp()}
    if(ai){
      e.score=ai.score
      e.category=ai.category||'AI questions'
      if(ai.approve){
        e.feed=ai.feed
        e.status='approved'
        e.enabled=true
        e.binding=ai.binding
      }
    }
    commit({...data,entries:data.entries.concat(e)},false)
    return e
  }
  function used(id){
    if(!id)return
    const stats=data.stats[id]??={useCount:0}
    stats.useCount++
    stats.lastUsed=stamp()
    if(!timer)timer=setTimeout(flush,30000).unref()
  }
  function flush(){
    if(timer){clearTimeout(timer);timer=null
      try{write(file,data)}catch{opts.onError?.('Dictionary usage could not be saved')}}
  }
  return {options,snapshot,change,observe,used,flush,lookup:s=>byPhrase.get(s),
    pendingCount:()=>entries.filter(e=>e.status==='pending').length}
}
module.exports={open,active,similar}
