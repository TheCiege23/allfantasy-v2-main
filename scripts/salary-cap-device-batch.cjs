// One-shot supervisor for the private staging worker. A redeploy must never
// replay paid sessions. The ordinary worker and clock continue independently.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const Redis = require('ioredis')
const E = process.env
assert.equal(E.RAILWAY_ENVIRONMENT_ID, 'f0c7fa84-c1a7-4e5e-803c-f4daaf15439d')
assert.equal(E.RAILWAY_SERVICE_ID, '301f73cd-caba-4d6a-a3dc-1d6fc3593e1d')
assert.equal(new URL(E.DATABASE_URL).hostname,'postgres.railway.internal')
assert.ok(E.REDIS_URL)
const [nonce, maxMinutes, list] = process.argv.slice(2)
assert.match(nonce,/^[a-z0-9]{12,40}$/)
const limit = Number(maxMinutes)
assert.ok(Number.isInteger(limit) && limit >= 0 && limit <= 55)
const plan = list.split(',')
assert.ok(plan.length<=22 && new Set(plan).size===plan.length)
for(const job of plan)assert.match(job,/^(preflight|wide|ios|android|mac)_(NFL|NHL|NBA|MLB|SOCCER|NCAAF|NCAAB)$/)
require('./salary-cap-staging-clock.cjs')

async function batch(){
  const redis = new Redis(E.REDIS_URL,{maxRetriesPerRequest:1,connectTimeout:8000})
  try{
    if(await redis.set('private-cap-device-run:'+nonce,'started','NX')!=='OK')return
  }finally{redis.disconnect()}
  let minutes=0,seconds=0
  const evidence=[]
  for(const job of plan){
    const [platform,sport]=job.split('_')
    const paid=!['preflight','wide'].includes(platform)
    if(paid && minutes+5>limit)break
    const env={...E,CAP_QA_CHAIN:'1',CAP_QA_DEVICE_RUN:'1',CAP_QA_FULL:platform,
      CAP_QA_GROUP:sport,CAP_QA_BROWSER:'1',CAP_QA_LIVE:'1'}
    console.log('LAB start',job,minutes,limit)
    const child=spawn(process.execPath,['--conditions=react-server','--import','tsx','scripts/salary-cap-room-rehearsal.cjs'],
      {env,stdio:['ignore','pipe','pipe']})
    const result=new Promise((resolve,reject)=>{
      child.on('error',reject)
      child.on('close',resolve)
    })
    let closed=0,secs=0,chain,os,start,rookie,live
    for(const stream of [child.stdout,child.stderr]){
      createInterface({input:stream}).on('line',line=>{
        if(!/^(CAP_DEVICE |CAP_PHONE |FLOW |CAP_CHAIN |RESULT (season|undefined|ERR|error|P[0-9]))/.test(line))return
        console.log('LAB',job,line.slice(0,205))
        const parts=line.split(' ')
        if(line.startsWith('CAP_DEVICE closed ')){
          const duration=Number(parts[3])
          closed++
          secs+=duration
          minutes+=Math.max(1,Math.ceil(duration/60))
        }
        if(line.startsWith('CAP_CHAIN '+sport+' ')){
          if(parts[3]==='PASS')chain=parts
          if(parts[3]==='OS')os=parts
        }
        if(parts[0]==='CAP_DEVICE'&&parts[1]===sport&&parts[3]==='PASS'){
          if(parts[2]==='startup')start=parts[4]
          if(parts[2]==='rookie')rookie=parts[4]
          if(parts[2]==='live')live=parts[5]
        }
      })
    }
    const code=await result
    seconds+=secs
    if(code!==0||!chain||!os||!start||![chain[2],os[2],rookie,live].every(id=>id===start)||
       closed!==(paid?2:0)||!Number.isFinite(seconds)){
      console.log('LAB failed',job,code,closed,minutes,seconds)
      break
    }
    const row=[job,...chain.slice(2),...os.slice(4),secs].join(' ')
    evidence.push(row)
    console.log('LAB verified',row)
  }
  for(const row of evidence)console.log('LAB record',row)
  console.log('LAB finished',evidence.length,plan.length,minutes,seconds)
}
batch().catch(e=>console.log('LAB aborted',e.name,e.code))
