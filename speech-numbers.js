'use strict'
const small='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const tens='zero ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
function cardinal(n){
  if(n<20)return small[n]
  if(n<100)return tens[Math.floor(n/10)]+(n%10?' '+small[n%10]:'')
  const scale=n>=1000000?1000000:n>=1000?1000:100
  const unit=scale===100?'hundred':scale===1000?'thousand':'million'
  return cardinal(Math.floor(n/scale))+' '+unit+(n%scale?' '+cardinal(n%scale):'')
}
const digits=s=>[...s].map(d=>small[Number(d)]).join(' ')
function speechNumbers(text){
  return text.replace(/\bMMSI (\d{9})\b/g,(_,s)=>'MMSI '+digits(s))
    .replace(/(?<![\w.:])-?\d{1,9}(?:\.\d+)?(?!\w|:\d|\.\d)/g,value=>{
      const [whole,fraction]=value.replace(/^-/,'').split('.')
      return (value.startsWith('-')?'minus ':'')+(/^0\d/.test(whole)?digits(whole):cardinal(Number(whole)))+
        (fraction?' point '+digits(fraction):'')
    })
}
module.exports={speechNumbers}
