// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * `scripts/ci/start-postgres.sh` — one registry refusing a shared runner must not fail a required check.
 *
 * Reproduces PR #5088 (2026-12-23): AWS's public registry answered "Data limit exceeded" on three attempts, the job
 * died in "Initialize containers", and no test ran. `docker` is a stub on PATH that refuses the registries listed in
 * REFUSED and logs every call.
 */
const SCRIPT = join(process.cwd(), 'scripts/ci/start-postgres.sh')
const URL = 'postgresql://someone:a-test-password@127.0.0.1:55494/somewhere'
const AWS = 'public.ecr.aws/docker/library'
const GOOGLE = 'mirror.gcr.io/library'
const HUB = 'docker.io/library'
let dir = ''

function run(args: string[], refused: string[] = [], ready = true) {
  dir = mkdtempSync(join(tmpdir(), 'ci-postgres-'))
  const bin = join(dir, 'bin')
  const log = join(dir, 'calls').replaceAll('\\', '/')
  mkdirSync(bin)
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  stub('timeout', 'shift; exec "$@"')
  stub('sleep', 'exit 0')
  stub('docker', `echo "$*" >> "${log}"
case "$1" in
  pull) for r in $REFUSED; do case "$3" in "$r"/*) echo "Error response from daemon: error from registry: Data limit exceeded" >&2; exit 1 ;; esac; done ;;
  exec) [ "$READY" = 1 ] ;;
esac`)
  const r = spawnSync('bash', [
    '-c', 'export PATH="$1:$PATH"; shift; exec bash "$@"', 'fixture',
    bin.replaceAll('\\', '/').replace(/^([a-z]):/i, '/$1'),
    SCRIPT.replaceAll('\\', '/'), ...args,
  ], { env: { ...process.env, REFUSED: refused.join(' '), READY: ready ? '1' : '0' }, encoding: 'utf8' })
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
  return { status: r.status, out: `${r.stdout}${r.stderr}`, calls, pulls: calls.filter((c) => c.startsWith('pull ')) }
}

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = ''
})

describe('start-postgres.sh', () => {
  it('takes the next copy of the image when the first registry refuses the runner', () => {
    const r = run(['16', URL], [AWS])
    expect(r.out).toContain('Data limit exceeded')
    expect(r.status, r.out).toBe(0)
    expect(r.pulls).toEqual([`pull --quiet ${AWS}/postgres:16`, `pull --quiet ${GOOGLE}/postgres:16`])
    const started = r.calls.find((c) => c.startsWith('run '))
    expect(started).toContain('--publish 55494:5432')
    expect(started).toContain('POSTGRES_USER=someone')
    expect(started).toContain('POSTGRES_PASSWORD=a-test-password')
    expect(started).toContain('POSTGRES_DB=somewhere')
    expect(started?.endsWith(`${GOOGLE}/postgres:16`)).toBe(true)
  })

  it('fails and says why when no registry will serve the image', () => {
    const r = run(['18', URL], [AWS, GOOGLE, HUB])
    expect(r.status).toBe(1)
    expect(r.out).toContain('::error::No registry would serve postgres:18')
    expect(r.pulls).toHaveLength(9)
    expect(r.calls.some((c) => c.startsWith('run '))).toBe(false)
  })

  it('fails when the server never accepts a connection', () => {
    const r = run(['16', URL], [], false)
    expect(r.status).toBe(1)
    expect(r.out).toContain('never accepted a connection')
  })

  it('refuses any database that is not on this machine', () => {
    for (const url of ['postgresql://a:b@db.example.com:5432/app', '', 'postgresql://a@127.0.0.1:5432/app']) {
      const r = run(['16', url])
      expect(r.status, url).toBe(1)
      expect(r.calls).toEqual([])
    }
  })
})

it('no browser lane in playwright.yml depends on a single registry', () => {
  const workflow = readFileSync(join(process.cwd(), '.github/workflows/playwright.yml'), 'utf8')
  expect(workflow).not.toMatch(/^ {4}services:/m)
  const jobs = workflow.match(/^ {4}runs-on:/gm) ?? []
  expect(jobs.length).toBeGreaterThan(0)
  expect(workflow.match(/bash scripts\/ci\/start-postgres\.sh 16 /g)).toHaveLength(jobs.length)
})

it('no workflow pulls its Postgres from a single registry', () => {
  const dir = join(process.cwd(), '.github/workflows')
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))
  expect(files.length).toBeGreaterThan(0)
  const pinned = files.filter((f) => /^\s*(image|container):.*postgres/m.test(readFileSync(join(dir, f), 'utf8')))
  expect(pinned, 'use scripts/ci/start-postgres.sh instead of a `services:` container').toEqual([])
})
