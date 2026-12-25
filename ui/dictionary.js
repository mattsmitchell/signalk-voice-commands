'use strict'
const $=id=>document.getElementById(id)
let data,current
if(self!==top)$('back').hidden=true
function add(parent,tag,caption){
  const el=document.createElement(tag)
  el.textContent=caption
  parent.append(el)
  return el
}
async function request(body){
  const r=await fetch('../dictionary',{cache:'no-store',redirect:'error',...(body?{
    method:'POST',headers:{'Content-Type':'application/json','X-Voice-Editor':'1'},
    body:JSON.stringify({...body,revision:data.revision})
  }:{})})
  const result=await r.json()
  if(!r.ok)throw Error(result.error||'Check admin login')
  data=result
  if(data.devices){
    $('devices').replaceChildren()
    for(const name of data.devices)add($('devices'),'option',name).value=name
  }
  for(const category of new Set(data.entries.map(e=>e.category))){
    if(!Array.from($('category').options).some(o=>o.value===category))add($('category'),'option',category)
  }
  $('undo').disabled=!data.undo
  $('counts').textContent=data.pending+' awaiting approval · '+data.entries.length+' entries · Changes apply to future requests only.'
  $('notice').textContent=body?'Saved. Boaty will refresh on its next vocabulary check.':''
  render()
}
function run(body){return request(body).catch(err=>{$('notice').textContent=err.message})}
function render(){
  if(!data)return
  const list=$('list'),query=$('query').value.toLowerCase(),status=$('status').value
  list.replaceChildren()
  $('bulk').hidden=true
  const rows=data.entries.filter(e=>
    (e.phrase+' '+e.command).toLowerCase().includes(query)&&
    (!status||(status==='disabled'?e.status==='approved'&&!e.enabled:e.status===status))&&
    ['origin','category'].every(k=>!$(k).value||$(k).value===e[k]))
  rows.sort((a,b)=>$('sort').value==='Most used'?(b.useCount||0)-(a.useCount||0):
    $('sort').value==='Recently used'?(b.lastUsed||'').localeCompare(a.lastUsed||''):
    Number(b.status==='pending')-Number(a.status==='pending')||a.phrase.localeCompare(b.phrase))
  if(!rows.length)add(list,'p','No matching entries.')
  for(const e of rows){
    const row=add(list,'article',''),desc=add(row,'div','')
    if(e.status==='pending'&&data.questions.includes(e.command)){
      const pick=add(desc,'input','')
      pick.type='checkbox'
      pick.value=e.id
      pick.setAttribute('aria-label','Select '+e.phrase)
      pick.onchange=()=>{$('bulk').hidden=!list.querySelector('input:checked')}
    }
    add(desc,'b',e.phrase)
    add(desc,'span','→ '+e.command)
    add(desc,'small',[e.origin,e.category,e.score!=null?'Score '+e.score+'/100':'',e.created?new Date(e.created).toLocaleDateString():'',e.status==='approved'&&!e.enabled?'disabled':e.status,
      e.type==='phrase'?(e.useCount||0)+' uses':'status names',e.lastUsed?new Date(e.lastUsed).toLocaleString():''].filter(Boolean).join(' · '))
    const button=(label,act)=>{add(row,'button',label).onclick=act}
    button(e.status==='approved'&&e.enabled?'Edit':'Review',()=>edit(e))
    if(e.status==='pending')button('Reject',()=>run({...e,op:'save',status:'rejected',enabled:false}))
    if(e.enabled)button('Disable',()=>run({...e,op:'save',enabled:false}))
    if(!e.factory||e.origin!=='factory'){
      const label=e.factory?'Reset':'Delete'
      button(label,()=>{if(confirm(label+' “'+e.phrase+'”?'))run({op:e.factory?'reset':'delete',id:e.id})})
    }
  }
}
function labels(){
  const equipment=$('type').value==='equipment'
  $('from').setAttribute('list',equipment?'devices':'')
  $('fromLabel').textContent=equipment?'Equipment name or slug':'Spoken phrase'
  $('toLabel').textContent=equipment?'Spoken names separated by |':'Existing command in plain English'
  $('help').textContent=equipment?'These names apply to status questions only.':
    'Use a complete command. Approval never executes it. Leave recognition off for transcription errors.'
  $('feedLabel').hidden=$('actionLabel').hidden=equipment
}
function edit(e={}){
  current=e
  $('title').textContent=e.id?'Review translation':'Add translation'
  $('from').value=e.phrase||''
  $('from').readOnly=!!(e.factory||e.legacy)
  $('type').value=e.type||'phrase'
  $('type').disabled=!!e.id
  $('to').value=e.command||''
  $('feed').checked=e.feed??true
  $('action').checked=false
  $('error').textContent=''
  $('save').textContent=e.enabled?'Save changes':'Approve and enable'
  labels()
  $('editor').showModal()
}
$('edit').onsubmit=async event=>{
  event.preventDefault()
  $('save').disabled=true
  try{
    await request({op:'save',id:current.id,type:$('type').value,phrase:$('from').value,command:$('to').value,
      status:'approved',enabled:true,feed:$('feed').checked,confirmAction:$('action').checked})
    $('editor').close()
  }catch(err){$('error').textContent=err.message}
  finally{$('save').disabled=false}
}
$('type').onchange=labels
$('cancel').onclick=()=>$('editor').close()
$('add').onclick=()=>edit()
$('refresh').onclick=()=>run()
$('undo').onclick=()=>{if(confirm('Restore the previous dictionary snapshot?'))run({op:'undo'})}
$('export').onclick=()=>{
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  a.download='voice-dictionary.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
for(const id of ['query','status','origin','category','sort'])$(id).oninput=render
request().then(()=>{
  const params=new URLSearchParams(location.search),phrase=params.get('phrase')
  if(phrase)edit(data.entries.find(e=>e.phrase===phrase)||{phrase,command:params.get('command'),feed:false})
}).catch(err=>{$('notice').textContent=err.message})

$('import').onclick=()=>$('file').click()
$('file').onchange=async event=>{
  try{
    const file=event.target.files[0]
    if(!file)return
    if(file.size>1000000)throw Error('Choose a JSON export under 1 MB.')
    const payload=JSON.parse(await file.text())
    if(payload.version!==1)throw Error('Unknown dictionary format.')
    if(confirm('Stage new enabled custom phrases for review? Equipment and existing entries are skipped.'))
      await run({op:'import',entries:payload.entries.filter(e=>e.type==='phrase'&&e.origin!=='factory'&&e.enabled)})
  }catch(err){$('notice').textContent=err.message}
  finally{event.target.value=''}
}
$('bulk').onclick=()=>{
  const ids=Array.from($('list').querySelectorAll('input:checked'),el=>el.value)
  if(confirm('Approve '+ids.length+' read-only questions for future use?'))run({op:'approveQuestions',ids})
}
