// Staging process entry point only. Keep the queue workers and independently
// run the application's dispatchers on the UTC boundaries in the manifest.
const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const env = process.env
assert.equal(env.RAILWAY_ENVIRONMENT_ID,'f0c7fa84-c1a7-4e5e-803c-f4daaf15439d')
assert.equal(env.RAILWAY_SERVICE_ID,'301f73cd-caba-4d6a-a3dc-1d6fc3593e1d')
assert.equal(new URL(env.DATABASE_URL).hostname,'postgres.railway.internal')
assert.ok(env.CRON_SECRET)
const manifest = require('../cron-schedule.json').crons
const jobs = ['draft-tick','waivers','season-week-roll'].map(name=>{
  const path='/api/cron/'+name
  const schedule=manifest.find(job=>job.path===path)?.schedule
  const every={'* * * * *':1,'*/5 * * * *':5,'0 * * * *':60}[schedule]
  assert.ok(every,'Unexpected schedule for '+path)
  return {path,every}
})
const active = new Set()
async function dispatch({path,every}) {
  if (active.has(path)) return
  active.add(path)
  try {
    const args = every===60 ? ['scripts/cron-dispatch.mjs'] : ['scripts/cron-fast-tier-loop.mjs','--once']
    const {stdout}=await promisify(execFile)(process.execPath,[...args,'--path',path],{
      env:{PATH:env.PATH,APP_URL:'http://salary-cap-web.railway.internal:3000',CRON_SECRET:env.CRON_SECRET},
      timeout:115000,
    })
    assert.ok(stdout.includes('OK') && stdout.includes(path))
    console.log('CAP_CLOCK OK',path,new Date().toISOString())
  } catch (e) { console.error('CAP_CLOCK FAILED',path,e.code || e.name) }
  finally { active.delete(path) }
}
function arm() {
  setTimeout(()=>{
    const minute=new Date().getUTCMinutes()
    for (const job of jobs) if (minute%job.every===0) void dispatch(job)
    arm()
  },60000-Date.now()%60000+100)
}
require('./start-worker.ts')
arm()
console.log('CAP_CLOCK armed',new Date().toISOString())
if(process.argv.includes('--verify-week')){
  const child=require('node:child_process').spawn(process.execPath,[
    '--conditions=react-server','--import','tsx','scripts/salary-cap-room-rehearsal.cjs'
  ],{env:{...env,CAP_QA_WEEK:'1',CAP_QA_LIVE:'0',CAP_QA_ACTIONS:'0'},stdio:'inherit'})
  child.once('exit',code=>console.log('CAP_WEEK observer exit',code))
}
