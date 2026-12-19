// Read only. Never roll back a database, copy an image, or promote a deployment.
import { pathToFileURL } from 'node:url'
import { DEFAULT_API } from './railway-batched-deploy.mjs'

const build = 'node scripts/league-release.cjs install && node scripts/league-release.cjs test && npm run build'
const migration = 'node scripts/league-release.cjs migrate'
const query = 'query {serviceInstance(environmentId:"2e0aba38-9e21-4df0-9957-484a346da227",serviceId:"26e55ff8-c945-4526-8523-f6bfa723357e") {buildCommand preDeployCommand activeDeployments {id status meta}} deployments(first:30,input:{projectId:"b13be9a3-b7ca-41c6-90cc-51cdf7cac3cf",serviceId:"26e55ff8-c945-4526-8523-f6bfa723357e",environmentId:"2e0aba38-9e21-4df0-9957-484a346da227"}) {edges{node{id status meta createdAt}}}}'
const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/

function guarded(buildCommand, commands) {
  return buildCommand === build && Array.isArray(commands) && commands.length === 1 && commands[0] === migration
}

export function inspectRelease({ meta }) {
  const manifest = meta?.serviceManifest
  if (!guarded(manifest?.build?.buildCommand, manifest?.deploy?.preDeployCommand)) return 'missing saved regression commands'
  if (meta.reason !== 'deploy' || meta.rollback || meta.redeploy) return 'snapshot restore or unknown deployment source'
  if (meta.repo !== 'TheCiege23/allfantasy-v2-main' || meta.branch !== 'main' ||
      !/^[0-9a-f]{40}$/.test(meta.commitHash ?? '')) return 'unverified main revision'
  return null
}

export function audit(data, { replace, expected, recent = false, now = Date.now() } = {}) {
  const instance = data?.serviceInstance
  if (!guarded(instance?.buildCommand, instance?.preDeployCommand)) throw Error('Production service commands changed. Restore the regression commands before rebuilding.')
  const live = instance.activeDeployments.filter(d => d.status === 'SUCCESS')
  if (live.length !== 1 || !idPattern.test(live[0].id)) throw Error('Cannot identify a single successful active release.')
  const current = live[0]
  if (replace) {
    // Only the preflight of a requested recovery may accept an unsafe snapshot.
    if (!idPattern.test(replace) || current.id !== replace) throw Error('Active deployment changed. Review the new release before recovery.')
    return current.id
  }
  const problem = inspectRelease(current)
  if (problem) throw Error('Unsafe live release ' + current.id + ' — ' + problem + '. Review and rebuild tested main using the recovery input.')
  if (expected && current.meta.commitHash !== expected) throw Error('Live commit does not match the tested commit.')
  if (recent) {
    // Also flag a short-lived restore even if a passing release replaced it between polls.
    for (const { node } of data.deployments.edges) {
      if (node.status === 'REMOVED' && Date.parse(node.createdAt) >= now - 3600000 && inspectRelease(node)) {
        throw Error('Live release passed, but a recent removed deployment needs review: ' + node.id)
      }
    }
  }
  return current.id
}

async function readState() {
  const token = process.env.RAILWAY_TOKEN
  if (!token) throw Error('Missing Railway project token.')
  const response = await fetch(DEFAULT_API, {
    method: 'POST', headers: { 'Project-Access-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }), signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw Error('Railway read failed with HTTP ' + response.status)
  const result = await response.json()
  if (result.errors?.length) throw Error('Railway did not return complete service history.')
  return result.data
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2]
  const expected = process.env.VERIFIED_SHA
  const replace = process.env.RECOVERY_ID
  if (!['monitor', 'before', 'after'].includes(mode) || (mode === 'before' && !replace) ||
      (mode === 'after' && !/^[a-f0-9]{40}$/.test(expected ?? ''))) throw Error('Invalid recovery parameters.')
  const options = mode === 'before' ? { replace } : mode === 'after' ? { expected } : { recent: true }
  const attempts = mode === 'after' ? 6 : 3
  for (let n = 1; n <= attempts; n++) {
    try {
      const id = audit(await readState(), options)
      if (mode === 'after' && (id === replace || id !== process.env.RELEASE_ID)) throw Error('Expected replacement deployment is not active.')
      console.log(mode === 'before' ? 'Confirmed recovery target ' + id : 'Checked Railway web release ' + id)
      break
    } catch (error) {
      if (n === attempts) {
        console.error('::error::' + error.message)
        process.exitCode = 1
      } else await new Promise(resolve => setTimeout(resolve, 10000))
    }
  }
}
