import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * Two browser specs run in a lane of their own, `core-heavy`, on the Turbopack dev server, and
 * the three core shards skip them. playwright.config.ts (CORE_HEAVY_SPECS) says why.
 *
 * That arrangement names the two specs in two places: a pattern the shards skip, and a list of
 * paths the lane runs. If the two drift apart, a spec that is skipped by the shards and not
 * listed in the lane runs NOWHERE, and nothing goes red: it simply stops being tested. These
 * hold the two together, in both directions.
 */

const root = process.cwd()
const config = readFileSync(join(root, 'playwright.config.ts'), 'utf8')
const workflow = readFileSync(join(root, '.github/workflows/playwright.yml'), 'utf8')

/** The pattern the shards skip, rebuilt from the config's own source. */
function skippedPattern(): RegExp {
  const m = config.match(/const CORE_HEAVY_SPECS = \/(.+)\/;/)
  expect(m, 'CORE_HEAVY_SPECS is declared as a regex literal').not.toBeNull()
  return new RegExp(m![1])
}

/** The spec paths the core-heavy step runs. */
function lanePaths(): string[] {
  const at = workflow.indexOf("if: matrix.lane == 'core-heavy'\n")
  expect(at, 'the core-heavy step exists').toBeGreaterThan(-1)
  const run = workflow.slice(at).match(/\n {6}run: (npx playwright test [^\n]+)/)
  expect(run, 'the core-heavy step runs playwright').not.toBeNull()
  return run![1].split(/\s+/).filter((part) => part.endsWith('.spec.ts'))
}

/** The env block of the step whose `if:` line is given. */
function stepEnv(ifLine: string): string {
  const at = workflow.indexOf(ifLine)
  expect(at, `step with ${ifLine.trim()}`).toBeGreaterThan(-1)
  const rest = workflow.slice(at)
  return rest.slice(0, rest.indexOf('\n      run: '))
}

describe('the core-heavy lane and the specs the shards skip', () => {
  it('runs specs that exist', () => {
    const paths = lanePaths()
    expect(paths.length).toBeGreaterThan(0)
    for (const path of paths) expect(existsSync(join(root, path)), path).toBe(true)
  })

  it('runs every spec the shards skip', () => {
    const pattern = skippedPattern()
    const names = pattern.source.match(/\(\?:([^)]+)\)/)
    expect(names, 'the pattern lists spec names as one alternation').not.toBeNull()
    const skipped = names![1].split('|').map((name) => `e2e/${name}.spec.ts`)
    expect(lanePaths().slice().sort()).toEqual(skipped.slice().sort())
  })

  it('skips, in the shards, every spec the lane runs (posix and windows paths)', () => {
    const pattern = skippedPattern()
    for (const path of lanePaths()) {
      expect(pattern.test(`/home/runner/work/repo/repo/${path}`), path).toBe(true)
      expect(pattern.test(`C:\\repo\\${path.replace(/\//g, '\\')}`), path).toBe(true)
    }
    // and nothing else: a neighbour with a similar name still runs in the shards
    expect(pattern.test('/repo/e2e/admin-timezone-smoke-extra.spec.ts')).toBe(false)
    expect(pattern.test('/repo/e2e/mobile/admin-timezone-smoke.spec.ts')).toBe(false)
  })

  it('applies the skip only when asked, so a local run still finds the specs', () => {
    expect(config).toContain("...(process.env.AF_E2E_SKIP_CORE_HEAVY === '1' ? [CORE_HEAVY_SPECS] : []),")
  })
})

describe('the workflow wiring', () => {
  it('has the lane beside the shards, off the pull_request list', () => {
    const lists = workflow.match(/fromJSON\('(\[[^']+\])'\)/g) ?? []
    const withShards = lists.filter((list) => list.includes('"lane":"core-shard-1"'))
    expect(withShards).toHaveLength(1)
    expect(withShards[0]).toContain('"lane":"core-heavy"')
    for (const list of lists.filter((l) => !l.includes('"lane":"core-shard-1"'))) {
      expect(list).not.toContain('"lane":"core-heavy"')
    }
  })

  it('sets the skip on the shards and not on the lane', () => {
    expect(stepEnv("if: startsWith(matrix.lane, 'core-shard-')\n      env:")).toContain("AF_E2E_SKIP_CORE_HEAVY: '1'")
    expect(stepEnv("if: matrix.lane == 'core-heavy'\n")).not.toContain('AF_E2E_SKIP_CORE_HEAVY')
  })

  it('puts only the lane on the Turbopack server', () => {
    expect(stepEnv("if: matrix.lane == 'core-heavy'\n")).toContain("AF_E2E_TURBO: '1'")
    expect(workflow.match(/AF_E2E_TURBO: /g)).toHaveLength(1)
  })

  it('gives the lane a browser and a database', () => {
    const lines = workflow.split('\n').filter((line) => line.includes("matrix.lane == 'core-heavy'"))
    // chromium install, schema, tenant seed, and the run step itself
    expect(lines).toHaveLength(4)
  })
})
