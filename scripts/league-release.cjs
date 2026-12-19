// Invoked by both GitHub Actions and the production Railway web service.
// Railway build command: node scripts/league-release.cjs install && node scripts/league-release.cjs test && npm run build
// Railway pre-deploy command: node scripts/league-release.cjs migrate
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const { tmpdir } = require('node:os')

const proof = '.league-release-pass'
const sha = process.env.RAILWAY_GIT_COMMIT_SHA
if (!/^[a-f0-9]{40}$/.test(sha || '')) throw new Error('Missing Railway Git commit. Release blocked.')
const suites = [
  '__tests__/core-app/my-leagues-rows.test.tsx',
  '__tests__/core-app/league-progress.test.ts',
  '__tests__/core-app/rail-row-league-card.test.tsx',
  '__tests__/portfolio-redesign.test.tsx',
  '__tests__/league-pairing.test.ts',
  '__tests__/railway-batched-deploy.test.ts',
]

// Never pass production credentials or the production React build to the tests.
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CI: 'true', NODE_ENV: 'test' }
function run(cli, ...args) {
  execFileSync(process.execPath, [require.resolve(cli), ...args], { env, stdio: 'inherit' })
}

function check() {
  fs.rmSync(proof, { force: true })
  for (const file of suites) fs.accessSync(file)
  run(join(require.resolve('vitest/package.json'), '..', 'vitest.mjs'), 'run', '--maxWorkers', '2', '--forbidOnly', ...suites)
  const dir = fs.mkdtempSync(join(tmpdir(), 'league-release-'))
  try {
    env.PLAYWRIGHT_JSON_OUTPUT_FILE = join(dir, 'report.json')
    run('@playwright/test/cli', 'test', '--config', 'playwright.league-progress.config.ts',
      '--reporter=list,json', '--output', join(dir, 'results'))
    const report = JSON.parse(fs.readFileSync(env.PLAYWRIGHT_JSON_OUTPUT_FILE, 'utf8'))
    const specs = report.suites.flatMap(s => s.specs)
    for (const project of ['Desktop Chrome', 'Mobile Chrome', 'Mobile Safari']) {
      for (const width of [320, 390, 1440]) {
        const spec = specs.find(s => s.title.endsWith(' at ' + width))
        const test = spec?.tests.find(t => t.projectName === project)
        if (test?.status !== 'expected' || test.expectedStatus !== 'passed' ||
            test.results.length !== 1 || test.results[0].status !== 'passed') {
          throw new Error('Missing or unsuccessful layout check: ' + project + ' at ' + width)
        }
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  fs.writeFileSync(proof, sha, { flag: 'wx' })
  console.log('League regressions passed for ' + sha)
}

switch (process.argv[2]) {
  case 'install':
    run('@playwright/test/cli', 'install', '--with-deps', 'chromium', 'webkit')
    break
  case 'test':
    check()
    break
  case 'migrate':
    if (fs.readFileSync(proof, 'utf8') !== sha) throw new Error('Regression commit mismatch. Release blocked.')
    console.log('Verified league regressions before migration for ' + sha)
    execFileSync(process.execPath, ['scripts/railway-prod-migrate.cjs'], { stdio: 'inherit' })
    break
  default:
    throw new Error('Expected install, test or migrate')
}
