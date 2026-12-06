const { spawn } = require('node:child_process')

const web = spawn(process.execPath, [
  require.resolve('next/dist/bin/next'),
  'start',
  ...process.argv.slice(2),
], { stdio: 'inherit' })

let worker
let restart
let stopping = false
const workerSource = process.env.AF_NFL_PILOT_WORKER_JS

function startPilotWorker() {
  const child = spawn(process.execPath, [
    '--require', './scripts/_audit-preload.cjs',
    '--import', 'tsx',
    '-e', workerSource,
  ], { stdio: 'inherit' })
  worker = child
  child.once('spawn', () => console.log('NFL mobile pilot worker process started.'))
  child.once('error', (err) => {
    console.error('NFL mobile pilot worker could not start.', err)
  })
  child.once('close', (code, signal) => {
    if (stopping || code === 0) return
    console.error('NFL mobile pilot worker stopped.', { code, signal })
    restart = setTimeout(startPilotWorker, 5_000)
  })
}

function stop(signal) {
  stopping = true
  clearTimeout(restart)
  web.kill(signal)
  worker?.kill(signal)
}

if (process.env.RAILWAY_PROJECT_ID === '3e73afdf-8ddb-4f43-bd40-a70c3b1d101f' &&
    process.env.RAILWAY_ENVIRONMENT_NAME === 'staging' && workerSource) {
  startPilotWorker()
}

process.once('SIGTERM', () => stop('SIGTERM'))
process.once('SIGINT', () => stop('SIGINT'))
web.once('error', (err) => {
  console.error('NFL staging web process could not start.', err)
})
web.once('close', (code) => {
  if (!stopping) stop('SIGTERM')
  process.exitCode = code ?? 1
})
