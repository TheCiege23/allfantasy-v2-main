// @vitest-environment node
/**
 * scripts/railway-batched-deploy.mjs — the batched Railway deploy (2026-10-06). Driven against a
 * fake GraphQL API and a fake clock: it must wait out a build in flight, deploy the NEWEST main,
 * follow that build to the end, and turn red on every failure — including an authorization denial,
 * which Railway returns as HTTP 200 with an `errors` array.
 */
import { describe, expect, it } from 'vitest'

import { audit } from '../scripts/railway-release-audit.mjs'
import { servedContains } from '../scripts/deploy-verify-wait.mjs'
import { DeployError, describeMachine, describeOutcome, runBatchedDeploy, SLOW_WARM_UP_MS, slowestWarmUp } from '../scripts/railway-batched-deploy.mjs'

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
        await expect(runBatchedDeploy(harness({ fetchImpl: api.fetchImpl, quietSeconds: 0, skipIfLive: true, contains: async () => false }).opts)).resolves.toMatchObject({ outcome: 'live' })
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

  describe('a run whose tested commit is older than the live one', () => {
    // 2026-12-24: a run tested 919cabf15 and waited for Railway. fd619931b, its child, was deployed
    // outside the workflow and went live meanwhile. The run then deployed 919cabf15 over it.
    const listing = (live: unknown) => (call: Call) =>
      call.query.includes('meta') ? { body: { data: { deployments: { edges: [{ node: { id: 'live', status: 'SUCCESS', meta: { commitHash: live } } }] } } } } : undefined
    const deployedShas = (api: { calls: Call[] }) => api.calls.filter((c) => c.query.includes('serviceInstanceDeployV2')).map((c) => c.variables.c)
    /** The real ancestry reader, over a fake GitHub that knows a straight line of commits, oldest first. */
    const github = (line: string[], asked: string[] = []) => (base: string, head: string) => {
      asked.push(`${base}...${head}`)
      const [b, h] = [line.indexOf(base), line.indexOf(head)]
      const status = b === h ? 'identical' : h > b ? 'ahead' : 'behind'
      const fetchImpl = async () => (b < 0 || h < 0 ? { ok: false, status: 404 } : { ok: true, json: async () => ({ status }) })
      return servedContains(base, head, { repo: 'o/r', token: '', fetchImpl: fetchImpl as unknown as typeof fetch, gitAncestor: () => null })
    }
    const run = async (live: unknown, over: Record<string, unknown>, inFlight = [0]) => {
      const api = fakeApi({ respond: listing(live), inFlight })
      const h = harness({ fetchImpl: api.fetchImpl, quietSeconds: 0, verifiedSha: SHA, skipIfLive: true, ...over })
      return { result: await runBatchedDeploy(h.opts), api, h }
    }

    it('live is newer: starts no build and says which commit stayed live', async () => {
      const { result, api, h } = await run(NEWER, { contains: github([SHA, NEWER]) })
      expect(result).toMatchObject({ outcome: 'superseded', sha: SHA, liveSha: NEWER, deploymentId: null })
      expect(deployedShas(api)).toEqual([])
      expect(h.logs.join('\n')).toMatch(/bbbbbbbbb is already live and contains aaaaaaaaa/)
      expect(describeOutcome(result)).toMatch(/^✅ .*`bbbbbbbbb`.*`aaaaaaaaa`.*no build started/)
    })

    it('reads the live commit after the wait, so a deployment that lands during it counts', async () => {
      let polls = 0
      const api = fakeApi({
        inFlight: [1, 0],
        respond: (call) => (call.query.includes('meta') ? listing(polls >= 2 ? NEWER : SHA)(call) : (call.query.includes('deployments(') && polls++, undefined)),
      })
      const h = harness({ fetchImpl: api.fetchImpl, quietSeconds: 0, verifiedSha: SHA, skipIfLive: true, contains: github([SHA, NEWER]) })
      await expect(runBatchedDeploy(h.opts)).resolves.toMatchObject({ outcome: 'superseded', liveSha: NEWER })
      expect(deployedShas(api)).toEqual([])
    })

    it('live is older: deploys', async () => {
      const { result, api } = await run(NEWER, { contains: github([NEWER, SHA]) })
      expect(result.outcome).toBe('live')
      expect(deployedShas(api)).toEqual([SHA])
    })

    it('live is equal: already live, and ancestry is not asked', async () => {
      const asked: string[] = []
      const { result, api } = await run(SHA, { contains: github([SHA], asked) })
      expect(result.outcome).toBe('already-live')
      expect(deployedShas(api)).toEqual([])
      expect(asked).toEqual([])
    })

    it('live is unreadable: deploys, and ancestry is not asked', async () => {
      for (const live of [undefined, 'abc', 42]) {
        const asked: string[] = []
        const { api } = await run(live, { contains: github([SHA, NEWER], asked) })
        expect(deployedShas(api)).toEqual([SHA])
        expect(asked).toEqual([])
      }
    })

    it('anything but a clear yes deploys: unknown commit, no answer, a throw, a truthy non-answer', async () => {
      const answers = [
        github([SHA]),
        async () => null,
        async () => { throw new Error('no such module') },
        async () => 'ahead',
      ]
      for (const contains of answers) {
        const { result, api, h } = await run(NEWER, { contains })
        expect(result.outcome).toBe('live')
        expect(deployedShas(api)).toEqual([SHA])
        expect(h.logs.join('\n')).toMatch(/Could not tell whether .* — deploying/)
      }
    })

    it('one unanswered request is retried, because giving up means rolling production back', async () => {
      let tries = 0
      const { result, api } = await run(NEWER, { contains: async () => (++tries < 2 ? null : true) })
      expect(result.outcome).toBe('superseded')
      expect(deployedShas(api)).toEqual([])
    })

    it('a deliberate older deploy goes ahead: a manual run, a recovery run, a named commit', async () => {
      const deliberate = { manual: { skipIfLive: false }, recovery: { skipIfLive: false, beforeDeploy: () => {} }, named: { verifiedSha: undefined, deploySha: SHA } }
      for (const over of Object.values(deliberate)) {
        const asked: string[] = []
        const { result, api } = await run(NEWER, { contains: github([SHA, NEWER], asked), ...over })
        expect(result).toMatchObject({ outcome: 'live', sha: SHA })
        expect(deployedShas(api)).toEqual([SHA])
        expect(asked).toEqual([])
      }
    })

    it('skipping leaves nothing undeployed: the queued run for a later merge still deploys it', async () => {
      const LATEST = 'c'.repeat(40)
      const contains = github([SHA, NEWER, LATEST])
      expect((await run(NEWER, { contains })).result.outcome).toBe('superseded')
      const next = await run(NEWER, { contains, verifiedSha: LATEST })
      expect(deployedShas(next.api)).toEqual([LATEST])
    })

    it('the workflow gives each run the newest main, queues without cancelling, and can read ancestry', async () => {
      const { readFileSync } = await import('node:fs')
      const yml = readFileSync('.github/workflows/railway-deploy.yml', 'utf8')
      expect(yml).toMatch(/ref: \$\{\{ github\.event_name == 'pull_request' && github\.sha \|\| 'refs\/heads\/main' \}\}/)
      expect(yml).toMatch(/cancel-in-progress: false/)
      const deploy = yml.split('  deploy:')[1]
      // The script loads this file at run time; without it every answer is "could not tell".
      expect(deploy).toMatch(/sparse-checkout: \|[\s\S]*scripts\/deploy-verify-wait\.mjs[\s\S]*sparse-checkout-cone-mode/)
      expect(deploy).toContain('GITHUB_TOKEN: ${{ github.token }}')
      expect(yml).toMatch(/^permissions:\n  contents: read$/m)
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

describe('a release that landed on a slow machine', () => {
  // 2027-01-01: e14537bb6 warmed up in 7162 ms and every home page took 8.6-13.7 s. The next release took 2365 ms.
  const ready = (ms: number, step = '/core 200 4056ms') => `[startup-rehearsal] ready after ${ms}ms: ${step}, trade value history ok 561ms`
  type Machine = { line?: string | null | (() => string | null); statuses?: string[] }

  /** A Railway that gives each release the next machine, and serves the old release until the new one succeeds. */
  function railway(machines: Machine[], hooks: { list?: (nodes: { id: string; status: string }[]) => unknown[]; refuse?: (call: Call) => boolean } = {}) {
    const calls: Call[] = []
    const releases: { id: string; status: string; left: string[]; line: Machine['line'] }[] = []
    const live = () => releases.find((r) => r.status === 'SUCCESS')
    const settle = (id: string, status: string) => {
      const r = releases.find((x) => x.id === id)!
      if (status === 'SUCCESS' && r.status !== 'SUCCESS') for (const old of releases) if (old.status === 'SUCCESS') old.status = 'REMOVED'
      r.status = status
      return r
    }
    const fetchImpl = async (_url: string, init: { body: string; headers: Record<string, string> }) => {
      const { query, variables } = JSON.parse(init.body)
      const call = { query, variables, headers: init.headers }
      calls.push(call)
      const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
      if (hooks.refuse?.(call)) return reply({ data: null, errors: [{ message: 'Problem processing request' }] })
      if (query.includes('serviceInstanceDeployV2')) {
        const m = machines[releases.length]
        if (!m) throw new Error('one release too many')
        const id = `dep-${releases.length + 1}`
        releases.unshift({ id, status: 'BUILDING', left: [...(m.statuses ?? ['BUILDING', 'DEPLOYING', 'SUCCESS'])], line: m.line })
        return reply({ data: { serviceInstanceDeployV2: id } })
      }
      if (query.includes('deploymentCancel')) {
        const r = settle(variables.id as string, 'REMOVED')
        r.left = []
        return reply({ data: { deploymentCancel: true } })
      }
      if (query.includes('deploymentLogs')) {
        const line = releases.find((r) => r.id === variables.id)?.line
        const message = typeof line === 'function' ? line() : line
        return reply({ data: { deploymentLogs: message ? [{ message }] : [] } })
      }
      if (query.includes('deployments(')) {
        const nodes = releases.map(({ id, status }) => ({ id, status }))
        return reply({ data: { deployments: { edges: (hooks.list ? hooks.list(nodes) : nodes).map((node) => ({ node })) } } })
      }
      if (query.includes('deployment(id')) {
        const r = releases.find((x) => x.id === variables.id)!
        if (r.left.length) settle(r.id, r.left.length > 1 ? r.left.shift()! : r.left[0])
        // A release that is replaced stays replaced, whatever its script says.
        if (r.status === 'SUCCESS') r.left = []
        return reply({ data: { deployment: { id: r.id, status: r.status } } })
      }
      throw new Error(`unexpected query ${query}`)
    }
    return { fetchImpl, calls, releases, live, deploys: () => calls.filter((c) => c.query.includes('serviceInstanceDeployV2')) }
  }
  const check = async (rw: ReturnType<typeof railway>, over: Record<string, unknown> = {}) => {
    const h = harness({ fetchImpl: rw.fetchImpl, quietSeconds: 0, verifiedSha: SHA, slowMs: SLOW_WARM_UP_MS, ...over })
    return { h, result: await runBatchedDeploy(h.opts) }
  }

  it('a quick machine: one release, and the summary says how quick', async () => {
    const rw = railway([{ line: ready(2365) }])
    const { result } = await check(rw)
    expect(rw.deploys()).toHaveLength(1)
    expect(result).toMatchObject({ outcome: 'live', deploymentId: 'dep-1', machine: { warmUps: [2365] } })
    expect(describeMachine(result)).toBe('Machine warm-up 2.4 s. This machine is quick enough.')
  })

  it('a slow machine: releases the same commit again and reports the release that is live now', async () => {
    const rw = railway([{ line: ready(7162) }, { line: ready(2365) }])
    const { result, h } = await check(rw)
    expect(rw.deploys().map((c) => c.variables)).toEqual([{ s: 'svc', e: 'env', c: SHA }, { s: 'svc', e: 'env', c: SHA }])
    expect(result).toMatchObject({ outcome: 'live', sha: SHA, deploymentId: 'dep-2', machine: { warmUps: [7162, 2365] } })
    expect(rw.live()?.id).toBe('dep-2')
    expect(describeOutcome(result)).toContain('dep-2')
    expect(describeMachine(result)).toBe('Machine warm-up 7.2 s → released again: 2.4 s. This machine is quick enough.')
    expect(h.logs.join('\n')).not.toContain(TOKEN)
  })

  it('uses only the normal deploy: the restore audit flags a redeploy, restart or rollback as unreviewed', async () => {
    const rw = railway([{ line: ready(7162) }, { line: ready(2365) }])
    await check(rw)
    const mutations = rw.calls.filter((c) => c.query.startsWith('mutation'))
    expect(mutations).toHaveLength(2)
    for (const m of mutations) expect(m.query).toContain('serviceInstanceDeployV2(')
  })

  it('moves at most twice, then stays and is still a green run', async () => {
    const rw = railway([{ line: ready(6408) }, { line: ready(6766) }, { line: ready(5244) }])
    const { result } = await check(rw)
    expect(rw.deploys()).toHaveLength(3)
    expect(result).toMatchObject({ outcome: 'live', deploymentId: 'dep-3', machine: { warmUps: [6408, 6766, 5244] } })
    expect(describeMachine(result)).toMatch(/Still a slow machine after 2 moves/)
  })

  it('draws the line between the slowest quick release and the quickest slow one that were measured', async () => {
    for (const [ms, releases] of [[4307, 1], [4499, 1], [4500, 2], [4590, 2]]) {
      const rw = railway([{ line: ready(ms) }, { line: ready(2365) }])
      await check(rw)
      expect(rw.deploys(), `${ms} ms`).toHaveLength(releases)
    }
  })

  it('a warm-up it cannot trust moves nothing: no line, a step that failed, a warm-up that gave up, no answer', async () => {
    const unusable: Machine['line'][] = [
      null,
      ready(23_000, '/core failed (timed out) 20001ms'),
      '[startup-rehearsal] gave up with 3 step(s) left after 46012ms: /core 200 41000ms',
    ]
    for (const line of unusable) {
      const rw = railway([{ line }])
      const { result } = await check(rw)
      expect(rw.deploys()).toHaveLength(1)
      expect(result).toMatchObject({ outcome: 'live', deploymentId: 'dep-1', machine: { warmUps: [] } })
      expect(describeMachine(result)).toBeNull()
    }
    const silent = railway([{ line: ready(7162) }], { refuse: (c) => c.query.includes('deploymentLogs') })
    const { result, h } = await check(silent)
    expect(silent.deploys()).toHaveLength(1)
    expect(result.outcome).toBe('live')
    expect(h.logs.join('\n')).toMatch(/Could not read how fast this machine is/)
  })

  it('waits for a line that arrives late', async () => {
    let asked = 0
    const rw = railway([{ line: () => (++asked < 4 ? null : ready(2365)) }])
    expect((await check(rw)).result).toMatchObject({ machine: { warmUps: [2365] } })
    expect(asked).toBe(4)
  })

  it('never deploys over a deployment somebody else has started or finished', async () => {
    const others: ((nodes: { id: string; status: string }[]) => unknown[])[] = [
      (nodes) => (nodes.length ? [{ id: 'by-hand', status: 'BUILDING' }, ...nodes] : nodes),
      (nodes) => (nodes.length ? [{ id: 'by-hand', status: 'SUCCESS' }, { ...nodes[0], status: 'REMOVED' }] : nodes),
      () => [],
    ]
    for (const list of others) {
      const rw = railway([{ line: ready(7162) }, { line: ready(2365) }], { list })
      const { result } = await check(rw)
      expect(rw.deploys()).toHaveLength(1)
      expect(result).toMatchObject({ outcome: 'live', deploymentId: 'dep-1' })
      expect(describeMachine(result)).toMatch(/Not moving/)
    }
  })

  it('a move that fails leaves the first release live, and the run green', async () => {
    for (const end of ['FAILED', 'CRASHED']) {
      const rw = railway([{ line: ready(7162) }, { statuses: ['DEPLOYING', end] }])
      const { result } = await check(rw)
      expect(rw.deploys()).toHaveLength(2)
      expect(rw.live()?.id).toBe('dep-1')
      expect(result).toMatchObject({ outcome: 'live', deploymentId: 'dep-1' })
      expect(describeMachine(result)).toMatch(new RegExp(`ended ${end}, so the release before it is still live`))
    }
  })

  it('a move that fails AND takes the first release down is red', async () => {
    const rw = railway([{ line: ready(7162) }, { statuses: ['DEPLOYING', 'SUCCESS', 'CRASHED'] }])
    // The move was live for a moment, which removed the release before it, and then crashed.
    const fetchImpl = async (url: string, init: { body: string; headers: Record<string, string> }) => {
      const res = await rw.fetchImpl(url, init)
      if (!init.body.includes('deployment(id') || !init.body.includes('dep-2')) return res
      const body = (await res.json()) as { data: { deployment: { status: string } } }
      if (body.data.deployment.status === 'SUCCESS') body.data.deployment.status = 'CRASHED'
      return { ...res, json: async () => body }
    }
    await expect(check({ ...rw, fetchImpl } as typeof rw)).rejects.toThrow(/ended CRASHED, and release dep-1 is REMOVED/)
  })

  it('a move that turns into a full build is cancelled, so later merges do not wait 20 minutes for it', async () => {
    const rw = railway([{ line: ready(7162) }, { statuses: ['BUILDING'] }])
    const { result } = await check(rw)
    const cancels = rw.calls.filter((c) => c.query.includes('deploymentCancel'))
    expect(cancels.map((c) => c.variables)).toEqual([{ id: 'dep-2' }])
    expect(rw.deploys()).toHaveLength(2)
    expect(rw.live()?.id).toBe('dep-1')
    expect(result).toMatchObject({ outcome: 'live', deploymentId: 'dep-1' })
    expect(describeMachine(result)).toMatch(/needed a full build, so it was cancelled/)
  })

  it('a move past its build is never cancelled, and is left alone after 20 minutes', async () => {
    const rw = railway([{ line: ready(7162) }, { statuses: ['DEPLOYING'] }])
    const { result, h } = await check(rw)
    expect(rw.calls.some((c) => c.query.includes('deploymentCancel'))).toBe(false)
    expect(result).toMatchObject({ outcome: 'live', deploymentId: 'dep-1' })
    expect(h.sleeps.reduce((a, b) => a + b, 0)).toBeLessThan(25 * 60_000)
  })

  it('Railway errors while it follows a move, or a refused release, do not turn the run red', async () => {
    let n = 0
    const flaky = railway([{ line: ready(7162) }, { line: ready(2365) }], {
      refuse: (c) => c.query.includes('deployment(id') && c.variables.id === 'dep-2' && ++n % 2 === 1,
    })
    expect((await check(flaky)).result).toMatchObject({ outcome: 'live', deploymentId: 'dep-2' })
    let deploys = 0
    const refused = railway([{ line: ready(7162) }], { refuse: (c) => c.query.includes('serviceInstanceDeployV2') && ++deploys === 2 })
    expect((await check(refused)).result).toMatchObject({ outcome: 'live', deploymentId: 'dep-1' })
  })

  it('is off unless asked for, and a run that deployed nothing checks nothing', async () => {
    const off = railway([{ line: ready(9000) }])
    const { result } = await check(off, { slowMs: undefined })
    expect(result).toEqual({ outcome: 'live', sha: SHA, deploymentId: 'dep-1', minutes: expect.any(Number) })
    expect(describeMachine(result)).toBeNull()
    expect(off.calls.some((c) => c.query.includes('deploymentLogs'))).toBe(false)
    const ended = railway([{ statuses: ['REMOVED'], line: ready(9000) }])
    expect((await check(ended)).result.outcome).toBe('removed')
    expect(ended.calls.some((c) => c.query.includes('deploymentLogs'))).toBe(false)
  })

  it('reads the line the server really writes', async () => {
    const { createRehearsalGate } = await import('../lib/http/startupRehearsal')
    const { vi } = await import('vitest')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const lineFor = async (run: () => Promise<number>) => {
        log.mockClear()
        await createRehearsalGate({ steps: [{ name: '/core', run }] }).ready()
        return [{ message: String(log.mock.calls[0][0]) }]
      }
      const ms = slowestWarmUp(await lineFor(async () => 200))
      expect(ms).toBeGreaterThanOrEqual(0)
      expect(ms).toBeLessThan(5_000)
      expect(slowestWarmUp(await lineFor(async () => Promise.reject(new Error('timed out'))))).toBeNull()
    } finally {
      log.mockRestore()
    }
    // Several servers: judged by the slowest one.
    expect(slowestWarmUp([{ message: ready(2365) }, { message: ready(7162) }])).toBe(7162)
    expect(slowestWarmUp(undefined)).toBeNull()
  })

  it('the workflow turns it on, can turn it off without a merge, and leaves a recovery alone', async () => {
    const { readFileSync } = await import('node:fs')
    const yml = readFileSync('.github/workflows/railway-deploy.yml', 'utf8')
    expect(yml).toContain("SLOW_MACHINE_CHECK: ${{ vars.RAILWAY_SLOW_MACHINE_CHECK == 'off' && '0' || '1' }}")
    expect(Number(/^    timeout-minutes: (\d+)$/m.exec(yml.split('  deploy:')[1])?.[1])).toBeGreaterThanOrEqual(45 + 45 + 2 * 20)
    expect(readFileSync('scripts/railway-batched-deploy.mjs', 'utf8')).toContain("env.SLOW_MACHINE_CHECK === '1' && !env.RECOVERY_ID")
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
