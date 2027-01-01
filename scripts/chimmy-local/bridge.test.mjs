import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createBridge} from './bridge.mjs'

test('only paired AllFantasy origins can use the four loopback operations',async t=>{
 const calls=[]
 const b=createBridge('test',async(url,opts)=>{
  calls.push([url,opts])
  return Response.json({service:'AllFantasyLocal'})
 })
 b.listen(0,'127.0.0.1')
 await once(b,'listening')
 t.after(()=>b.close())
 const base='http://127.0.0.1:'+b.address().port
 function call(path,origin='https://www.allfantasy.ai',token='test',method='POST'){
  return fetch(base+path,{method,headers:{origin,authorization:'Bearer '+token}})
 }
 assert.equal((await call('/ocr','https://evil.example')).status,403)
 assert.equal((await call('/ocr','https://www.allfantasy.ai.evil.example')).status,403)
 assert.equal((await call('/search',undefined,'wrong')).status,401)
 assert.equal((await call('/other')).status,404)
 assert.equal((await call('/speak','http://localhost:3000','','OPTIONS')).status,204)
 assert.equal(calls.length,0)
 for(const path of ['/health','/search','/speak','/ocr','/transcribe']){
  const r=await call(path)
  assert.equal(r.status,200)
  assert.equal(r.headers.get('access-control-allow-origin'),'https://www.allfantasy.ai')
  const [url,opts]=calls.at(-1)
  assert.equal(url,'http://127.0.0.1:18147'+path)
  assert.deepEqual(opts.headers,{'X-AF-Local':'1'})
  assert.equal(opts.redirect,'error')
 }
})
