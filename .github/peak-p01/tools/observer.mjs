import {isBuiltin,registerHooks} from 'node:module'
import {createHash} from 'node:crypto'
import {readFileSync,realpathSync,writeSync} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {channel} from 'node:diagnostics_channel'
import assert from 'node:assert/strict'
const hash=x=>createHash('sha256').update(x).digest('hex')
const emit=x=>writeSync(2,JSON.stringify(x)+'\n')
const bytes=readFileSync(new URL('./paths.json',import.meta.url))
assert.equal(hash(bytes),process.argv[3])
const expected=JSON.parse(bytes)
assert.equal(realpathSync(process.cwd()),expected.root)
assert.equal(process.execPath,expected.exe)
assert.equal(process.version,'v24.12.0')
assert.equal(hash(readFileSync(new URL(import.meta.url))),expected.hook)
emit({k:'bootstrap',version:process.version,sha:expected.hook,pins:hash(bytes),cwd:process.cwd()})
const modules=new Set()
registerHooks({load(url,ctx,chain) {
 if(isBuiltin(url))return chain(url,ctx)
 const file=fileURLToPath(url)
 assert.equal(pathToFileURL(file).href,url)
 assert.equal(file,realpathSync(file))
 assert.ok(Object.hasOwn(expected.modules,url) && !modules.has(url))
 const disk=hash(readFileSync(file))
 assert.equal(disk,expected.modules[url])
 const m=chain(url,ctx)
 assert.ok(m.source)
 const observed=hash(m.source)
 assert.equal(observed,disk)
 emit({k:'module',url,disk,observed})
 modules.add(url)
 return m
}})
channel('child_process').subscribe(({process:p})=>{
 p.once('spawn',()=>{
  const sha=hash(p.spawnargs.at(-1)),args=p.spawnargs.slice(1,-1)
  emit({k:'program',pid:p.pid,exe:p.spawnfile,args,sha})
  assert.equal(p.spawnfile,expected.exe)
  assert.equal(sha,expected.worker)
  assert.deepEqual(args,['--permission','--no-addons','--max-old-space-size=48','--disallow-code-generation-from-strings','--unhandled-rejections=strict','--input-type=module','--eval'])
  p.once('close',(code,signal)=>emit({k:'close',pid:p.pid,code,signal}))
 })
})
process.once('exit',()=>assert.equal(modules.size,Object.keys(expected.modules).length))
