import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const workflow=readFileSync(new URL('./subject/.github/workflows/verify.yml',import.meta.url))
const sha=(alg,data)=>createHash(alg).update(data).digest('hex')
const expectedDigest=sha('sha256',workflow)
assert.equal(expectedDigest,'8ee6c7a3295e52f217fc4ad42e545aa072e44ab1afa24bfb0f257e1a846242cf')
const scripts={
  lint:'eslint .',test:'node --test tests/*.test.mjs',check:'npm run build',
  build:'npm run check:source && tsc -b && vite build && npm run check:dist',
  'check:source':'npm run lint && npm test && npm run check:privacy && npm run check:assets && npm run check:docs',
  'check:privacy':'node scripts/check-privacy.mjs','check:assets':'node scripts/check-assets.mjs',
  'check:docs':'node scripts/check-docs.mjs','check:dist':'node scripts/check-assets.mjs --dist'
}
const file=raw=>({size:Buffer.byteLength(raw),type:'file',encoding:'base64',content:Buffer.from(raw).toString('base64')})
export function scenario(name,count,ci) {
 const tag=x=>sha('sha1',name+'-'+x)
 const base=tag('parent'),head=tag('branch'),merge=tag('merge')
 const repo={full_name:'TokenPeak/peak-app'},number=21
 const path='.github/workflows/verify.yml'
 const status=['queued','in_progress'].includes(ci)?ci:'completed'
 const pr={number,head:{sha:head,ref:'dev',repo},base:{sha:base,ref:'main',repo},merge_commit_sha:merge,
   state:'open',draft:false,mergeable:true,changed_files:count,additions:count,deletions:count}
 const run={id:51,run_number:31,run_attempt:1,workflow_id:19,head_sha:head,path,display_title:'peak-pr-'+number+'-'+merge,
   name:'Verify Peak',event:'pull_request',head_branch:'dev',repository:repo,head_repository:repo,
   pull_requests:[{number,head:{sha:head},base:{sha:base}}],status,conclusion:status==='completed'?ci:null}
 const complete={status:'completed',conclusion:'success'}
 const jobs=[24,26].map(n=>({...complete,id:810+n,run_id:51,run_attempt:1,name:'verify ('+n+')',head_sha:head,
  steps:['npm ci --no-audit --no-fund','npm run check','node --test tests/integration/release.test.mjs'].map(s=>({...complete,name:'Run '+s}))}))
 const values=new Map()
 const pullPath='/pulls/'+number,jobPath='/actions/runs/51/attempts/1/jobs'
 const statesPath='/commits/'+merge+'/statuses?per_page=100'
 values.set(pullPath,pr).set(jobPath,{total_count:2,jobs})
 values.set('/actions/runs/51',run).set('/actions/workflows/verify.yml',{path,id:19,state:'active'})
 values.set('/actions/workflows/verify.yml/runs?event=pull_request&head_sha='+head+'&per_page=100',{total_count:1,workflow_runs:[run]})
 values.set('/git/ref/heads/main',{object:{sha:base}}).set('/git/ref/heads/dev',{object:{sha:head}})
 values.set('/contents/'+path+'?ref='+merge,file(workflow)).set('/contents/package.json?ref='+merge,file(JSON.stringify({scripts})))
 const a={sha:tag('old-tree'),truncated:false,tree:[]},b={sha:tag('new-tree'),truncated:false,tree:[]}
 for(const t of [a,b])values.set('/git/trees/'+t.sha+'?recursive=1',t)
 for(const id of [base,head,merge])values.set('/git/commits/'+id,{sha:id,tree:{sha:id===base?a.sha:b.sha},parents:[{sha:base},{sha:head}]})
 function add(t,path,line) {
  const raw=Buffer.from(line+'\n')
  const id=sha('sha1',Buffer.concat([Buffer.from('blob '+raw.length+'\0'),raw]))
  t.tree.push({path,mode:'100644',size:raw.length,type:'blob',sha:id})
  values.set('/git/blobs/'+id,{...file(raw),sha:id})
  return id
 }
 const files=[]
 for(let j=1;j<=count;j++) {
  const filename='src/notes-'+j+'.ts',left='old'+j,right='new'+j
  add(a,filename,left)
  files.push({filename,status:'modified',sha:add(b,filename,right),additions:1,deletions:1,patch:'@@ -1,1 +1,1 @@\n-'+left+'\n+'+right})
 }
 for(let offset=0;offset<files.length;offset+=100) {
  const page=offset/100+1
  values.set(pullPath+'/files?per_page=100&page='+page,files.slice(offset,offset+100))
 }
 return {run:structuredClone(run),base,expectedDigest,pullPath,jobPath,statesPath,values}
}
