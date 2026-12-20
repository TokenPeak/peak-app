// New contract assertions only. No imports of archived drivers or production adapters.
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { runGate } from './subject/scripts/pr-gate/gate.mjs'
import { makeSimulation, assess } from './subject/scripts/pr-gate/review.mjs'
import { digest, makeManifest } from './subject/scripts/pr-gate/manifest.mjs'
import { makeBatches } from './subject/scripts/pr-gate/batches.mjs'
import { scenario } from './fiction.mjs'
import { historicalData } from './examples.mjs'
const plan = JSON.parse(process.argv[2])
const sides = ['codex','claude']
const pending = [[41,'pending']]
const reviewId = (side,body) => digest(side+'\n'+JSON.stringify(body))
const unknown = new Set(['unknown','receipt-lost','confirmation-offline'])
const terminal = new Set(['error','failure','success'])
const wait = new Set(['queued','in_progress'])
const interruptionNames = ['declined','unknown','receipt-lost','confirmation-offline','consumer-offline','platform-unavailable','pending-offline']
const finalUnknown = new Set(['evidence-after-t2','final-jobs','final-files','final-history','final-marker'])
const countChanges = new Set(['first-read','workflow-unavailable','log','new-version-t1','new-version-t2','job-refresh',
  'first-jobs','second-jobs','evidence-before','evidence-after-t1',...finalUnknown])

// Independently reconstruct the inputs to both reviews and each private synthesis from synthetic data.
async function compareReviewInputs(data, binding, shape) {
  const {digest:signature,...proof}=binding
  assert.equal(digest(JSON.stringify(proof)),signature)
  const {version:v}=proof
  const source=async path=>structuredClone(data.values.get(path))
  const manifest=await makeManifest(await source(data.pullPath),data.run,41,source,v.evidence)
  assert.equal(proof.manifestId,manifest.id)
  assert.deepEqual(v,manifest.version)
  assert.equal(v.pendingId,41)
  assert.equal(proof.writer,7)
  assert.equal(v.evidence.workflowDigest,data.expectedDigest)
  assert.match(v.evidence.policyId,/^[a-f0-9]{64}$/)
  assert.deepEqual(v.evidence.jobs,data.values.get(data.jobPath).jobs.map(j=>[j.name,j.id]).sort())
  const parts=makeBatches(manifest)
  const requests=[]
  const summaries={codex:[],claude:[]}
  let index=1
  for(const part of parts) {
    const body=JSON.parse(part.data)
    assert.equal(part.first,index)
    assert.equal(body.manifestId,manifest.id)
    assert.ok(Buffer.byteLength(part.data)<=96000)
    for(const file of body.files) {
      const page=data.values.get(data.pullPath+'/files?per_page=100&page='+Math.ceil(index/100))
      const entry=page[(index-1)%100]
      assert.equal(file.index,index++)
      assert.equal(file.content,entry.patch)
      if(file.to!==null) assert.equal(file.to,entry.sha)
    }
    for(const provider of sides) {
      const id=reviewId(provider,body)
      const {phase,first,count}=part
      requests.push({provider,phase,id,first,count})
      summaries[provider].push({first,count,report:{provider,reviewId:id,passed:true,findings:[]}})
    }
  }
  assert.equal(index,manifest.entries.length+1)
  if(parts.length>1) {
    const files=manifest.entries.map(({index,filename,previous,kind,status,additions,deletions})=>
      ({index,filename,previous,kind,status,additions,deletions}))
    for(const provider of sides) {
      const phase='cross-batch'
      const own={version:v,manifestId:manifest.id,phase,files,receipts:summaries[provider]}
      requests.push({provider,phase,id:reviewId(provider,own),first:1,count:files.length})
    }
  }
  assert.deepEqual(proof.reviews,requests)
  assert.equal(new Set(requests.map(r=>r.id)).size,requests.length)
  if(shape==='pages')assert.equal(parts.length,7)
  if(shape==='utf8')assert.deepEqual(parts.map(p=>p.count),[1,1,1])
  if(shape==='file-ops') {
    const e=manifest.entries
    assert.equal(e[0].from,null)
    assert.equal(e[1].to,null)
    assert.equal(e[2].previous,'previous.ts')
    assert.equal(e[3].content,data.files[3].patch)
  }
}
async function exercise(spec, coordination) {
  const [name,count,condition,expected,trace,childCount]=spec
  const ci=condition==='failed'?'failure':wait.has(condition)?condition:'success'
  const data=['pages','utf8','file-ops','other-pr'].includes(condition)?historicalData(condition):scenario(name,count,ci)
  const interruption=interruptionNames.includes(condition)?condition:'none'
  const mode=['veto','veto-final','second-veto'].includes(condition)?'veto':
    ['p1','p1-final'].includes(condition)?'p1':['review-exit','preflight','probe'].includes(condition)?'nonzero':'clean'
  const stage=['veto-final','p1-final'].includes(condition)?3:condition==='second-veto'?2:
    ['preflight','probe'].includes(condition)?0:1
  const target=stage===0?(condition==='preflight'?1:4):condition==='veto'?'codex':'claude'
  const sim=makeSimulation(mode,stage,target,count===32?'claude':undefined,interruption)
  const logs=[],observations=[],pauses=[],unmapped=[]
  const counters={jobs:0,finalStatus:0,events:0,readAfterSuccess:0}
  function observe(point) {
    const {statuses,audit:a}=sim.snapshot()
    const phase=a.phases.at(-1)?.step??(a.binding?'staged':'pre')
    const state=statuses[0]?.state??'empty'
    observations.push({point,phase,state,receipt:a.receipt,final:a.finalCheck,consumer:a.consumer})
    return {phase,state,final:a.finalCheck}
  }
  async function read(path) {
    const {phase,state,final}=observe(path===data.statesPath?'status':path===data.pullPath?'snapshot':path===data.jobPath?'jobs':'data')
    const checking=final==='checking'
    if(state==='success') counters.readAfterSuccess++
    if(['staged','T1','T2'].includes(phase) && !pauses.includes(phase)) {
      pauses.push(phase)
      observe('hold')
      await Promise.resolve()
      observe('microtask')
      await turn()
      observe('turn')
      if(coordination && checking) {
        coordination.arrive(sim.snapshot())
        await coordination.release
      }
      observe('resume')
    }
    if ((condition==='first-read' && path===data.pullPath) ||
        (condition==='workflow-unavailable' && path.includes('/verify.yml/runs?')) ||
        (condition==='final-files' && checking && path.includes('/files?'))) {
      counters.events++;throw Error('offline')
    }
    if (path===data.pullPath && ((condition==='new-version-t1'&&phase==='T1') ||
        (condition==='new-version-t2'&&checking))) {
      counters.events++
      return scenario(name+'-new',count,'success').values.get(data.pullPath)
    }
    if(path===data.jobPath) {
      counters.jobs++
      if ((condition==='first-jobs'&&counters.jobs===1)||(condition==='second-jobs'&&counters.jobs===2)||
          (condition==='final-jobs'&&checking)) {counters.events++;throw Error('offline')}
      if(condition==='job-refresh'&&checking) {
        counters.events++
        const current=structuredClone(data.values.get(path))
        current.jobs[0].id+=1000
        return current
      }
    }
    if(path===data.statesPath) {
      if(checking)counters.finalStatus++
      if ((condition==='evidence-before'&&phase==='staged')||(condition==='evidence-after-t1'&&phase==='T1')||
          (condition==='evidence-after-t2'&&checking)||(condition==='final-marker'&&checking&&counters.finalStatus===2)) {
        counters.events++
        throw Error('offline')
      }
      if(condition==='final-history'&&checking) {counters.events++;return undefined}
      return sim.snapshot().statuses
    }
    if(!data.values.has(path)) {unmapped.push(path);throw Error('fixture missing')}
    return structuredClone(data.values.get(path))
  }
  async function log(message) {
    observe('log')
    logs.push(message)
    if(condition==='log'&&message==='claude PASS'){counters.events++;throw Error('offline')}
  }
  observe('initial')
  const result=await runGate({run:data.run,base:data.base,expectedDigest:data.expectedDigest,...sim,get:read,log})
    .then(value=>({value}),e=>({value:'rejected',message:e.message}))
  const boundary=observations.length
  observe('settled')
  const settled=sim.snapshot()
  await turn()
  observe('later')
  const {audit:a,records,statuses}=settled
  const history=statuses.toReversed().map(s=>[s.id,s.state])
  const desired=expected==='no-record'?[]:terminal.has(expected)?[...pending,[42,expected]]:pending
  const record={name,spec,desired,result,history,counters,unmapped,logs,pauses,boundary,observations,...settled}
  console.log(JSON.stringify(record))
  assert.deepEqual(settled,sim.snapshot())
  assert.deepEqual(unmapped,[])
  assert.deepEqual(history,desired)
  assert.equal(result.value,['success','pending'].includes(expected)?expected:'rejected')
  const steps=trace?trace.split(' '):[]
  assert.deepEqual(a.phases.map(r=>r.step),steps)
  assert.equal(a.attempts,steps.length?1:0)
  assert.equal(a.platform,condition==='platform-unavailable'?'unavailable':'simulated')
  assert.equal(a.authority,steps.includes('T1')?'committed':['declined','unknown'].includes(condition)?condition:'none')
  assert.equal(a.publisher,steps.includes('T2')?'confirmed':unknown.has(condition)?'unknown':'unconfirmed')
  const expectedReceipt=steps.includes('T2')||condition==='confirmation-offline'?'verified':
    steps.includes('T1')&&condition!=='receipt-lost'?'received':'absent'
  assert.equal(a.receipt,expectedReceipt)
  const expectFinal=finalUnknown.has(condition)?'unknown':['new-version-t2','job-refresh'].includes(condition)?'rejected':
    steps.includes('T2')?'passed':'not-run'
  assert.equal(a.finalCheck,expectFinal)
  const allowed=a.platform==='simulated'&&a.receipt==='verified'&&a.publisher==='confirmed'&&
    a.authority==='committed'&&a.finalCheck==='passed'&&condition!=='consumer-offline'
  assert.equal(allowed,expected==='success')
  assert.equal(a.consumer,allowed?'eligible':'blocked')
  assert.equal(counters.events,countChanges.has(condition)?1:0)
  assert.equal(counters.readAfterSuccess,0)
  assert.equal(records.length,childCount)
  assert.ok(records.every(r=>r.reaped&&r.signal===null))
  assert.equal(records.filter(r=>!r.delivered).length,mode==='nonzero'?1:0)
  assert.ok(records.every(r=>r.exit===0&&r.delivered||r.exit===3&&!r.delivered))
  const reviews=records.filter(r=>r.kind==='review')
  assert.deepEqual(records.filter(r=>r.kind!=='review').map(r=>r.kind),['pull','probe','pull','probe'].slice(0,childCount))
  assert.deepEqual(reviews.map(r=>r.provider),Array.from({length:Math.max(0,(childCount-4)/2)},()=>sides).flat())
  assert.ok(observations.slice(0,boundary).every(e=>['empty','pending'].includes(e.state)&&e.consumer==='blocked'))
  for(const e of a.phases) {
    assert.equal(e.latest,e.step==='T3'?'success':'pending')
    assert.equal(e.consumer,e.step==='T3'?'eligible':'blocked')
    if(e.step==='T3')assert.equal(e.finalCheck,'passed')
    if(e.step==='T2')assert.equal(e.receipt,'verified')
  }
  for(const phase of pauses) {
    const rows=observations.filter(r=>r.phase===phase&&['hold','microtask','turn','resume'].includes(r.point))
    assert.equal(rows.length,4)
    assert.ok(rows.every(r=>r.state==='pending'&&r.consumer==='blocked'))
  }
  if(steps.includes('T2')) {
    assert.ok(observations.some(e=>e.phase==='T2'&&e.final==='checking'&&e.point==='turn'&&e.state==='pending'))
  }
  if(a.finalCheck==='passed') {
    const {operation,manifestId,digest,writer,version}=a.binding
    assert.deepEqual(a.finalEvidence,{operation,binding:digest,manifestId,merge:version.merge,pendingId:version.pendingId,writer,result:'passed'})
    assert.equal(counters.finalStatus,2)
  } else assert.equal(a.finalEvidence,null)
  if(a.binding) {
    assert.ok(logs[0].startsWith('Manifest '+a.binding.manifestId+', '))
    assert.equal(logs.filter(m=>m.endsWith(' PASS')).length,reviews.length)
    assert.equal(a.binding.reviews.length,reviews.length)
    await compareReviewInputs(data,a.binding,condition)
  } else assert.equal(a.attempts,0)
  if(allowed) {
    assert.equal(counters.jobs,5)
    assert.deepEqual(pauses,['staged','T1','T2'])
    assert.equal(statuses[0].closed,records.length)
    if(count===32) assert.ok(reviews[1].order<reviews[0].order)
  }
  if(expected==='pending')assert.equal(counters.jobs,0)
  if(expected==='failure')assert.equal(result.message,'At least one review blocked this change')
  if(condition==='platform-unavailable')assert.equal(result.message,'Authority capability unavailable')
  if(condition==='pending-offline')assert.equal(result.message,'Status publication not confirmed')
  if(['receipt-lost','unknown'].includes(condition))assert.equal(result.message,'Authority result unknown')
  if(condition==='confirmation-offline')assert.equal(result.message,'Publisher confirmation unavailable')
  if(condition==='consumer-offline')assert.equal(result.message,'Consumer unavailable')
  if(condition==='declined')assert.equal(result.message,'Authority declined')
  if(condition.startsWith('new-version'))assert.equal(result.message,'Stale or ineligible PR')
  if(condition.startsWith('evidence-')||['first-read','final-jobs','final-marker'].includes(condition))assert.equal(result.message,'Evidence read failed')
  if(condition==='job-refresh')assert.equal(result.message,'Review version changed')
  if(condition==='log')assert.equal(result.message,'Gate logging failed')
  if(condition==='final-marker')assert.equal(counters.finalStatus,2)
  if(condition==='p1-final')assert.ok(logs.some(x=>x.startsWith('claude P1 ')))
  return {record,readSnapshot:sim.snapshot}
}
if(plan[0]==='parallel') {
  const held=Promise.withResolvers(),release=Promise.withResolvers()
  const primary=exercise(plan[1],{arrive:held.resolve,release:release.promise})
  const first=await Promise.race([held.promise,primary.then(()=>null)])
  assert.ok(first)
  assert.equal(first.audit.finalCheck,'checking')
  assert.equal(first.audit.consumer,'blocked')
  assert.deepEqual(first.statuses.map(x=>x.state),['pending'])
  const other=await exercise(plan[2])
  release.resolve()
  const good=await primary
  assert.equal(good.readSnapshot().audit.consumer,'eligible')
  assert.equal(other.readSnapshot().audit.consumer,'blocked')
  assert.deepEqual(other.readSnapshot().statuses,other.record.statuses)
  console.log(JSON.stringify({parallel:true,waiting:first.audit.finalCheck,waitingState:first.statuses[0].state,
    after:[good.record.result.value,other.record.result.value]}))
} else if(plan[0]==='advisory-parser') {
  // Parser unit check only. It cannot enter the registration or publication path.
  const input={id:'local-parser',first:1,count:1}
  const findings=[{file:1,line:2,severity:'P2',category:'wallet'}]
  const report={verdict:'PASS',reviewId:input.id,complete:true,reviewedFiles:[1],findings}
  const stdout=JSON.stringify({type:'result',subtype:'success',is_error:false,structured_output:report})
  const observed=assess('claude',{code:0,signal:null,timedOut:false,stdout},input)
  console.log(JSON.stringify({parserOnly:true,observed}))
  assert.deepEqual(observed,{passed:true,findings})
} else await exercise(plan)
