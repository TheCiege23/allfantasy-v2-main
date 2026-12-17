#!/usr/bin/env node
// Read-only. Use the active successful Railway revisions, never the latest build request.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const dockerfiles = {
  scheduler: 'Dockerfile.cron',
  imports: 'scripts/Dockerfile.import-worker',
  brackets: 'Dockerfile.bracket-results',
}
const services = ['web', 'worker', ...Object.keys(dockerfiles)]
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

// These three runtime images use literal, context-relative COPY sources. Reject
// unfamiliar formats instead of silently treating a missing input as equivalent.
export function inputs(file, source) {
  const paths = new Set([file, '.dockerignore', file + '.dockerignore'])
  let copies = 0
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (/^(FROM|USER|WORKDIR|ENV|CMD)\s/i.test(line) || line === 'RUN node --check league-import-worker.mjs') continue
    const [op, ...args] = line.split(/\s+/)
    if (op.toUpperCase() !== 'COPY' || args.length < 2 ||
        args.some(path => !/^[\w.][\w./-]*$/.test(path) || path.split('/').includes('..'))) {
      throw new Error('Unsupported image input in ' + file + ': ' + line)
    }
    for (const path of args.slice(0, -1)) paths.add(path)
    copies++
  }
  if (!copies) throw new Error('No COPY inputs in ' + file)
  return [...paths]
}

function resolveRevision(value, run) {
  if (!/^[a-f0-9]{7,40}$/i.test(value ?? '')) throw new Error('Supply a Git commit SHA for every service and target')
  return run('rev-parse', '--verify', value + '^{commit}')
}

export function verify(revisions, run = git) {
  const target = resolveRevision(revisions.target, run)
  const results = services.map(service => {
    const sha = resolveRevision(revisions[service], run)
    const [ahead, behind] = run('rev-list', '--left-right', '--count', sha + '...' + target).split(/\s+/).map(Number)
    const row = { service, sha, ahead, behind }
    if (ahead && behind) return { ...row, status: 'diverged' }
    if (!behind) return { ...row, status: ahead ? 'contains-target' : 'current' }
    const file = dockerfiles[service]
    if (!file) return { ...row, status: 'behind' }
    const paths = new Set([sha, target].flatMap(ref => inputs(file, run('show', ref + ':' + file))))
    const changed = run('diff', '--name-only', sha, target, '--', ...paths).split('\n').filter(Boolean)
    return { ...row, changed, status: changed.length ? 'behind' : 'unchanged-inputs' }
  })
  return { target, results, ok: results.every(row => ['current', 'contains-target', 'unchanged-inputs'].includes(row.status)) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const revisions = {}
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].slice(2)
    if (!args[i].startsWith('--') || !['target', ...services].includes(key) || key in revisions) {
      throw new Error('Expected --target --web --worker --scheduler --imports --brackets with one SHA each')
    }
    revisions[key] = args[i + 1]
  }
  const report = verify(revisions)
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exitCode = 1
}
