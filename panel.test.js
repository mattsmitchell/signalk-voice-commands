const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')

test('AI visible outside collapsed settings, single console link, save preserves user settings',async()=>{
  const state=[]
  let i=0,saved
  const React={
    createElement:(tag,props,...children)=>({tag,props,children}),
    useEffect(){},useRef:current=>({current}),
    useState(initial){
      const slot=i++
      if(!(slot in state))state[slot]=initial
      return [state[slot],value=>{state[slot]=typeof value==='function'?value(state[slot]):value}]
    }
  }
  const context={React}
  vm.runInNewContext(fs.readFileSync(__dirname+'/public/remoteEntry.js','utf8'),context)
  const panel=(await context.signalk_voice_commands.get('./PluginConfigurationPanel'))().default
  const configuration={attitude:5,wakePhrases:'hey boson',queue:'helm',circuits:[{slug:'Salon'}]}
  function render(){
    i=0
    const root=panel({configuration,save:value=>{saved=value}})
    const walk=node=>node?.tag?[node,...node.children.flatMap(walk)]:[]
    assert.doesNotMatch(JSON.stringify(root),/emma|iframe/i)
    const nodes=walk(root)
    assert.equal(nodes.filter(n=>n.tag==='a').length,1)
    return {nodes,ai:walk(root.children.find(n=>n.tag==='section'))}
  }
  const first=render()
  const select=first.ai.find(n=>n.tag==='select')
  assert.equal(select.props.value,'off')
  select.props.onChange({target:{value:'review'}})
  const next=render()
  assert.equal(next.ai.find(n=>n.tag==='select').props.value,'review')
  await next.nodes.find(n=>n.children.includes('Save configuration')).props.onClick()
  assert.equal(JSON.stringify(saved),JSON.stringify({...configuration,aiMode:'review'}))
})
