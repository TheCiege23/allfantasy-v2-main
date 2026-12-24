// @vitest-environment node
/**
 * scripts/railway-batched-deploy.mjs — the batched Railway deploy (2026-10-06). Driven against a
 * fake GraphQL API and a fake clock: it must wait out a build in flight, deploy the NEWEST main,
 * follow that build to the end, and turn red on every failure — including an authorization denial,
 * which Railway returns as HTTP 200 with an `errors` array.
 */
import { describe, expect, it } from 'vitest'

import { audit } from '../scripts/railway-release-audit.mjs'
import { DeployError, runBatchedDeploy } from '../scripts/railway-batched-deploy.mjs'

const SHA = 'a'.repeat(40)
const NEWER = 'b'.repeat(40)
const TOKEN = 'rw_project_token_SECRET_123'

type Call = { query: string; variables: Record<string, unknown>; headers: Record<string, string> }

/** A fake Railway API: `inFlight` answers per list call, `statuses` per status call. */
function fakeApi(opts: {
  inFlight?: number[]
  statuses?: string[]
  deployId?: string | null
  respond?: (call: Call) => { status?: number; body: unknown } | undefined
}) {
  const calls: Call[] = []
  const inFlight = [...(opts.inFlight ?? [0])]
  const statuses = [...(opts.statuses ?? ['SUCCESS'])]
  const fetchImpl = async (_url: string, init: { body: string; headers: Record<string, string> }) => {
    const { query, variables } = JSON.parse(init.body)
    const call = { query, variables, headers: init.headers }
    calls.push(call)
    const custom = opts.respond?.(call)
    const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })
    if (custom) return reply(custom.status ?? 200, custom.body)
    if (query.includes('deployments(')) {
      const busy = inFlight.length > 1 ? inFlight.shift()! : inFlight[0]
      const edges = Array.from({ length: busy }, (_, i) => ({ node: { id: `old${i}`, status: 'BUILDING' } }))
      edges.push({ node: { id: 'live', status: 'SUCCESS' } })
      return reply(200, { data: { deployments: { edges } } })
    }
    if (query.includes('serviceInstanceDeployV2')) {
      return reply(200, { data: { serviceInstanceDeployV2: opts.deployId === undefined ? 'dep-123' : opts.deployId } })
    }
    if (query.includes('deployment(id')) {
      const s = statuses.length > 1 ? statuses.shift()! : statuses[0]
      return reply(200, { data: { deployment: { id: 'dep-123', status: s } } })
    }
    throw new Error(`unexpected query ${query}`)
  }
  return { fetchImpl, calls }
}

function harness(over: Record<string, unknown> = {}) {
  let t = 0
  const sleeps: number[] = []
  const logs: string[] = []
  return {
    sleeps,
    logs,
    opts: {
      token: TOKEN,
      projectId: 'proj',
      environmentId: 'env',
      serviceId: 'svc',
      repoUrl: 'https://example.invalid/repo.git',
      quietSeconds: 180,
      pollSeconds: 30,
      waitIdleSeconds: 600,
      waitBuildSeconds: 1800,
      now: () => t,
      sleep: async (ms: number) => {
        sleeps.push(ms)
        t += ms
      },
      log: (m: string) => logs.push(m),
      readSha: () => SHA,
      ...over,
    },
  }
}

describe('runBatchedDeploy', () => {
  it('waits the quiet window, waits out a build in flight, deploys the newest main, and follows it to live', async () => {
    const api = fakeApi({ inFlight: [2, 1, 0], statuses: ['BUILDING', 'DEPLOYING', 'SUCCESS'] })
    const h = harness({ fetchImpl: api.fetchImpl })
    const r = await runBatchedDeploy(h.opts)
    expect(r).toMatchObject({ outcome: 'live', sha: SHA, deploymentId: 'dep-123' })
    expect(h.sleeps[0]).toBe(180_000)
    const order = api.calls.map((c) => (c.query.includes('deployments(') ? 'list' : c.query.includes('Deploy') ? 'deploy' : 'status'))
    // Three in-flight checks (2, 1, 0) BEFORE the deploy — never a second build while one runs.
    expect(order).toEqual(['list', 'list', 'list', 'deploy', 'status', 'status', 'status'])
    const deploy = api.calls.find((c) => c.query.includes('serviceInstanceDeployV2'))!
    expect(deploy.variables).toEqual({ s: 'svc', e: 'env', c: SHA })
    expect(deploy.headers['Project-Access-Token']).toBe(TOKEN)
  })

  it('deploys the commit read AT DEPLOY TIME, so merges during the wait ride along', async () => {
    let reads = 0
    let sleptBeforeRead = -1
    const api = fakeApi({ inFlight: [1, 0] })
    const h = harness({ fetchImpl: api.fetchImpl, readSha: () => ((sleptBeforeRead = h.sleeps.length), ++reads, NEWER) })
    await runBatchedDeploy(h.opts)
    expect(reads).toBe(1)
    // Read only after the quiet window AND the in-flight wait (2 sleeps), never at the start.
    expect(sleptBeforeRead).toBe(2)
    expect(api.calls.find((c) => c.query.includes('serviceInstanceDeployV2'))!.variables.c).toBe(NEWER)
  })

  it('an authorization denial is HTTP 200 with an errors array — that is a failure, not a success', async () => {
    const api = fakeApi({
      respond: () => ({ status: 200, body: { data: null, errors: [{ message: 'Not Authorized', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] } }),
    })
    const h = harness({ fetchImpl: api.fetchImpl, quietSeconds: 0 })
    await expect(runBatchedDeploy(h.opts)).rejects.toThrow(/Not Authorized/)
    expect(api.calls.some((c) => c.query.includes('serviceInstanceDeployV2'))).toBe(false)
  })

  it('a build that ends FAILED or CRASHED turns the run red', async () => {
    for (const end of ['FAILED', 'CRASHED']) {
      const h = harness({ fetchImpl: fakeApi({ statuses: ['BUILDING', end] }).fetchImpl, quietSeconds: 0 })
      await expect(runBatchedDeploy(h.opts)).rejects.toThrow(new RegExp(`ended ${end}`))
    }
  })

  it('a build in flight that never clears is reported, and no second build is started', async () => {
    const api = fakeApi({ inFlight: [1] })
    const h = harness({ fetchImpl: api.fetchImpl, quietSeconds: 0, waitIdleSeconds: 120 })
    await expect(runBatchedDeploy(h.opts)).rejects.toThrow(/in flight for over 2 min/)
    expect(api.calls.some((c) => c.query.includes('serviceInstanceDeployV2'))).toBe(false)
  })

  it('its own build stuck past the limit is red', async () => {
    const h = harness({ fetchImpl: fakeApi({ statuses: ['BUILDING'] }).fetchImpl, quietSeconds: 0, waitBuildSeconds: 90 })
    await expect(runBatchedDeploy(h.opts)).rejects.toThrow(/still BUILDING after/)
  })

  it('an unreadable main commit, a missing token, or no deployment id never deploys anything silently', async () => {
    const bad = fakeApi({})
    await expect(runBatchedDeploy(harness({ fetchImpl: bad.fetchImpl, quietSeconds: 0, readSha: () => 'not-a-sha' }).opts)).rejects.toThrow(/Could not read the main commit/)
    expect(bad.calls.some((c) => c.query.includes('serviceInstanceDeployV2'))).toBe(false)

    const none = fakeApi({})
    await expect(runBatchedDeploy(harness({ fetchImpl: none.fetchImpl, token: '' }).opts)).rejects.toBeInstanceOf(DeployError)
    expect(none.calls).toHaveLength(0)

    await expect(runBatchedDeploy(harness({ fetchImpl: fakeApi({ deployId: null }).fetchImpl, quietSeconds: 0 }).opts)).rejects.toThrow(/no deployment id/)
  })

  it('a superseded build is reported, not treated as a failure; quiet 0 does not sleep first', async () => {
    const h = harness({ fetchImpl: fakeApi({ statuses: ['REMOVED'] }).fetchImpl, quietSeconds: 0 })
    expect(await runBatchedDeploy(h.opts)).toMatchObject({ outcome: 'removed' })
    expect(h.sleeps).toEqual([])
  })

  describe('a run that finds its commit already live', () => {
    // 2026-11-25: 976895ad17 was built by the 04:52 run and again by the 05:00 run queued behind it.
    const liveList = (sha: unknown) => (call: Call) =>
      call.query.includes('meta') ? { body: { data: { deployments: { edges: [{ node: { id: 'old', status: 'REMOVED', meta: { commitHash: NEWER } } }, { node: { id: 'live', status: 'SUCCESS', meta: { commitHash: sha } } }] } } } } : undefined
    const deployed = (api: { calls: Call[] }) => api.calls.some((c) => c.query.includes('serviceInstanceDeployV2'))

    it('skips an already live tested commit even if main advanced', async () => {
      const api = fakeApi({ respond: liveList(SHA) })
      const h = harness({ fetchImpl: api.fetchImpl, verifiedSha: SHA, readSha: () => NEWER, skipIfLive: true })
      await expect(runBatchedDeploy(h.opts)).resolves.toMatchObject({ outcome: 'already-live', sha: SHA })
      expect(deployed(api)).toBe(false)
    })

    it('starts no build and reports it as a success', async () => {
      const api = fakeApi({ respond: liveList(SHA) })
      const h = harness({ fetchImpl: api.fetchImpl, quietSeconds: 0, skipIfLive: true })
      await expect(runBatchedDeploy(h.opts)).resolves.toMatchObject({ outcome: 'already-live', sha: SHA, deploymentId: null })
      expect(deployed(api)).toBe(false)
      expect(h.logs.join('\n')).toMatch(/already live/)
    })

    it('still deploys when the live commit is older, missing or malformed', async () => {
      for (const live of [NEWER, undefined, 'abc', 42]) {
        const api = fakeApi({ respond: liveList(live) })
        await expect(runBatchedDeploy(harness({ fetchImpl: api.fetchImpl, quietSeconds: 0, skipIfLive: true }).opts)).resolves.toMatchObject({ outcome: 'live' })
        expect(deployed(api)).toBe(true)
      }
    })

    it('still deploys when the live commit cannot be read at all', async () => {
      const api = fakeApi({ respond: (call) => (call.query.includes('meta') ? { body: { errors: [{ message: 'Cannot query field "meta"' }] } } : undefined) })
      const h = harness({ fetchImpl: api.fetchImpl, quietSeconds: 0, skipIfLive: true })
      await expect(runBatchedDeploy(h.opts)).resolves.toMatchObject({ outcome: 'live' })
      expect(deployed(api)).toBe(true)
      expect(h.logs.join('\n')).toMatch(/Could not read the live commit/)
    })

    it('is off unless asked for, and a named commit always builds', async () => {
      const plain = fakeApi({ respond: liveList(SHA) })
      await runBatchedDeploy(harness({ fetchImpl: plain.fetchImpl, quietSeconds: 0 }).opts)
      expect(deployed(plain)).toBe(true)
      expect(plain.calls.some((c) => c.query.includes('meta'))).toBe(false)
      const named = fakeApi({ respond: liveList(SHA) })
      await runBatchedDeploy(harness({ fetchImpl: named.fetchImpl, quietSeconds: 0, skipIfLive: true, deploySha: SHA }).opts)
      expect(deployed(named)).toBe(true)
    })

    it('the workflow asks for it on a push and never on a manual run', async () => {
      const { readFileSync } = await import('node:fs')
      const yml = readFileSync('.github/workflows/railway-deploy.yml', 'utf8')
      expect(yml).toMatch(/^\s*SKIP_IF_LIVE: \$\{\{ github\.event_name == 'push' && '1' \|\| '0' \}\}/m)
    })
  })

  describe('a newer commit went live while the run waited', () => {
    // 2026-12-24: this job tested 919cabf15 and waited; fd619931b was deployed by hand and went
    // live; the job then deployed 919cabf15 over it.
    const live = (sha: unknown) => (call: Call) =>
      call.query.includes('meta') ? { body: { data: { deployments: { edges: [{ node: { id: 'live', status: 'SUCCESS', meta: { commitHash: sha } } }] } } } } : undefined
    const deployed = (api: { calls: Call[] }) => api.calls.some((c) => c.query.includes('serviceInstanceDeployV2'))
    /** NEWER contains SHA; nothing else is known. */
    const contains = async (expected: string, served: string) => expected === SHA && served === NEWER
    const run = async (liveSha: unknown, over: Record<string, unknown> = {}) => {
      const api = fakeApi({ inFlight: [1, 0], respond: live(liveSha) })
      const h = harness({ fetchImpl: api.fetchImpl, quietSeconds: 0, verifiedSha: SHA, contains, ...over })
      return { api, h, result: await runBatchedDeploy(h.opts) }
    }

    it('leaves the newer commit live, on a push and on a manual run', async () => {
      for (const skipIfLive of [true, false]) {
        const { api, h, result } = await run(NEWER, { skipIfLive })
        expect(result).toMatchObject({ outcome: 'newer-live', sha: SHA, live: NEWER, deploymentId: null })
        expect(deployed(api)).toBe(false)
        expect(h.logs.join('\n')).toMatch(/newer/)
      }
    })

    it('reads the live commit after the wait for idle, not before it', async () => {
      const { api } = await run(NEWER)
      const lists = api.calls.filter((c) => c.query.includes('deployments('))
      expect(lists.map((c) => c.query.includes('meta'))).toEqual([false, false, true])
    })

    it('deploys over an older or unrelated live commit', async () => {
      const { api, result } = await run(SHA, { verifiedSha: NEWER })
      expect(result).toMatchObject({ outcome: 'live', sha: NEWER })
      expect(deployed(api)).toBe(true)
    })

    it('a manual run still rebuilds the commit that is already live', async () => {
      const { api } = await run(SHA, { contains: async () => true })
      expect(deployed(api)).toBe(true)
    })

    it('asks again when GitHub cannot tell, then deploys and says so', async () => {
      const answers = [null, null, true]
      expect((await run(NEWER, { contains: async () => answers.shift() })).result.outcome).toBe('newer-live')
      for (const unsure of [async () => null, async () => Promise.reject(new Error('down'))]) {
        const { api, h } = await run(NEWER, { contains: unsure })
        expect(deployed(api)).toBe(true)
        expect(h.logs.join('\n')).toMatch(/Could not tell/)
      }
      expect(deployed((await run(undefined)).api)).toBe(true)
    })

    it('a commit named by a person, and a recovery, may go backwards', async () => {
      expect(deployed((await run(NEWER, { deploySha: SHA })).api)).toBe(true)
      expect(deployed((await run(NEWER, { contains: undefined })).api)).toBe(true)
    })

    it('the workflow gives the job what the check needs, and the restore monitor still loads', async () => {
      const { readFileSync } = await import('node:fs')
      const deploy = readFileSync('.github/workflows/railway-deploy.yml', 'utf8').split('  deploy:')[1]
      expect(deploy).toContain('scripts/deploy-verify-wait.mjs')
      expect(deploy).toMatch(/GITHUB_TOKEN: \$\{\{ github\.token \}\}/)
      const script = readFileSync('scripts/railway-batched-deploy.mjs', 'utf8')
      expect(script).toMatch(/^\s*contains: env\.RECOVERY_ID \? undefined : servedContains,/m)
      // The monitor checks out only this script and the audit, so a static import would break it.
      expect(script).not.toMatch(/^import .*deploy-verify-wait/m)
    })
  })

  it('deploys only the tested SHA when main moves during checks', async () => {
    const api = fakeApi({})
    await runBatchedDeploy(harness({ fetchImpl: api.fetchImpl, verifiedSha: SHA, readSha: () => NEWER }).opts)
    expect(api.calls.find((c) => c.query.includes('serviceInstanceDeployV2'))!.variables.c).toBe(SHA)
  })

  it('rejects an empty regression output without falling back to main', async () => {
    const api = fakeApi({})
    await expect(runBatchedDeploy(harness({ fetchImpl: api.fetchImpl, verifiedSha: '' }).opts)).rejects.toThrow(/Could not read the main commit/)
    expect(api.calls.some((c) => c.query.includes('serviceInstanceDeployV2'))).toBe(false)
  })

  it('requires account and browser checks before the production job', async () => {
    const { readFileSync } = await import('node:fs')
    const [checks, deploy] = readFileSync('.github/workflows/railway-deploy.yml', 'utf8').split('  deploy:')
    expect(checks).toContain('run: node scripts/league-release.cjs test')
    const gate = readFileSync('scripts/league-release.cjs', 'utf8')
    expect(gate).toContain('__tests__/core-app/my-leagues-rows.test.tsx')
    expect(gate).toContain('playwright.league-progress.config.ts')
    expect(checks).not.toContain('RAILWAY_DEPLOY_TOKEN }}')
    expect(deploy).toContain('needs: regression')
    expect(deploy).toContain('VERIFIED_SHA: ${{ needs.regression.outputs.sha }}')
  })

  it('DEPLOY_SHA overrides the newest main', async () => {
    const api = fakeApi({})
    await runBatchedDeploy(harness({ fetchImpl: api.fetchImpl, quietSeconds: 0, deploySha: NEWER, readSha: () => SHA }).opts)
    expect(api.calls.find((c) => c.query.includes('serviceInstanceDeployV2'))!.variables.c).toBe(NEWER)
  })

  it('never writes the token to its log', async () => {
    const h = harness({ fetchImpl: fakeApi({ inFlight: [1, 0], statuses: ['BUILDING', 'SUCCESS'] }).fetchImpl })
    await runBatchedDeploy(h.opts)
    expect(h.logs.join('\n')).not.toContain(TOKEN)
  })
})

describe('Railway web restore audit', () => {
  const id = '12345678-0000-0000-0000-000000000001'
  const commands = {
    buildCommand: 'node scripts/league-release.cjs install && node scripts/league-release.cjs test && npm run build',
    preDeployCommand: ['node scripts/league-release.cjs migrate'],
  }
  const meta = {
    serviceManifest: { build: commands, deploy: commands },
    reason: 'deploy', repo: 'TheCiege23/allfantasy-v2-main', branch: 'main', commitHash: SHA,
  }
  const live = { id, status: 'SUCCESS', meta }
  const state = { serviceInstance: { ...commands, activeDeployments: [live] } }
  it('accepts the guarded release and checks its revision', () => {
    expect(audit(state, { expected: SHA })).toBe(id)
    expect(() => audit(state, { expected: NEWER })).toThrow(/commit/)
  })
  it('distinguishes saved release settings from the current service settings', () => {
    const old = { ...live, meta: { ...meta, serviceManifest: {} } }
    const restored = { serviceInstance: { ...commands, activeDeployments: [old] } }
    expect(() => audit(restored)).toThrow(/Unsafe live/)
    expect(audit(restored, { replace: id })).toBe(id)
    expect(() => audit(restored, { replace: id.slice(0, -1) + '2' })).toThrow(/changed/)
    expect(() => audit({ serviceInstance: { ...restored.serviceInstance, buildCommand: 'npm run build' } }, { replace: id })).toThrow(/commands changed/)
  })
  it.each(['rollback', 'redeploy', 'unknown'])('flags %s even with matching commands', reason => {
    const snapshot = { ...live, meta: { ...meta, reason } }
    expect(() => audit({ serviceInstance: { ...commands, activeDeployments: [snapshot] } })).toThrow(/Unsafe live/)
    const node = { ...snapshot, status: 'REMOVED', createdAt: new Date().toISOString() }
    expect(() => audit({ ...state, deployments: { edges: [{ node }] } }, { recent: true })).toThrow(/recent removed/)
  })
  it('stops before mutation if the release changed while waiting for Railway', async () => {
    const api = fakeApi({ inFlight: [1, 0] })
    const h = harness({ fetchImpl: api.fetchImpl, beforeDeploy: () => audit(state, { replace: 'stale' }) })
    await expect(runBatchedDeploy(h.opts)).rejects.toThrow(/changed/)
    expect(api.calls.some(c => c.query.includes('serviceInstanceDeployV2'))).toBe(false)
  })
})
