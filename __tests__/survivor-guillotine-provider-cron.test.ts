import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {NextRequest} from 'next/server'
const deps=vi.hoisted(()=>({auth:vi.fn(),ingest:vi.fn(),telemetry:vi.fn(),classified:vi.fn()}))
vi.mock('@/app/api/cron/_auth',()=>({requireCronAuth:deps.auth}))
vi.mock('@/lib/production-health/syncJobRunTelemetry',()=>({withSyncJobRun:deps.telemetry}))
vi.mock('@/lib/survivor-guillotine/providerIngestion',()=>({ingestSGProviderData:deps.ingest}))
import {GET} from '@/app/api/cron/survivor-guillotine-ingest/route'
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv('SG_PROVIDER_INGEST_ENABLED','true');deps.auth.mockReturnValue(true);deps.ingest.mockResolvedValue({ok:true,sport:'NFL'});deps.telemetry.mockImplementation(async(meta,run,classify)=>{const result=await run();deps.classified(meta.jobName,classify(result));return result})});afterEach(()=>vi.unstubAllEnvs())
describe('scheduled provider ingress',()=>{
 it('requires cron authorization before calling any provider',async()=>{deps.auth.mockReturnValue(false);expect((await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest?sport=NFL'))).status).toBe(401);expect(deps.ingest).not.toHaveBeenCalled()})
 it('refuses a disabled feed rather than acknowledging a successful no-op',async()=>{vi.stubEnv('SG_PROVIDER_INGEST_ENABLED','false');expect((await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest?sport=NFL'))).status).toBe(503);expect(deps.ingest).not.toHaveBeenCalled()})
 it('rejects invalid sport and period input before provider traffic',async()=>{for(const query of ['sport=MLB','sport=NFL&week=19','sport=NBA&season=NaN','sport=NBA&date=bad'])expect((await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest?'+query))).status).toBe(400);expect(deps.ingest).not.toHaveBeenCalled()})
 it('reports provider failures as unsuccessful to the scheduler',async()=>{deps.ingest.mockResolvedValue({ok:false,sport:'NBA',error:'Incomplete provider boxes'});const response=await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest?sport=NBA'));expect(response.status).toBe(503);expect((await response.json()).ok).toBe(false)})
 it('passes the explicitly selected real provider period to ingestion',async()=>{expect((await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest?sport=NFL&season=2026&week=7'))).status).toBe(200);expect(deps.ingest).toHaveBeenCalledWith({sport:'NFL',season:2026,week:7,date:undefined})})
})

describe('combined provider schedule',()=>{
 it('runs each sport and fails the schedule if either provider fails',async()=>{
  deps.ingest.mockImplementation(async ({sport}: {sport:string})=>({ok:sport==='NFL',sport}))
  const response=await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest'))
  expect(response.status).toBe(503)
  expect(deps.ingest.mock.calls.map(([arg])=>arg.sport).sort()).toEqual(['NBA','NFL'])
  expect((await response.json()).ok).toBe(false)
  expect(deps.classified).toHaveBeenCalledWith('cron-survivor-guillotine-provider',expect.objectContaining({status:'failed'}))
 })
 it('records waiting, not success, when games are still in their grace window and nothing was written',async()=>{
  deps.ingest.mockResolvedValue({ok:true,sport:'NBA',written:0,waitingForGames:['g1']})
  const response=await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest?sport=NBA'))
  expect(response.status).toBe(200)
  expect(deps.classified).toHaveBeenCalledWith('cron-survivor-guillotine-provider-nba',expect.objectContaining({status:'waiting'}))
 })
 it('records success when games were written even if another is still waiting',async()=>{
  deps.ingest.mockResolvedValue({ok:true,sport:'NBA',written:40,waitingForGames:['g1']})
  await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest?sport=NBA'))
  expect(deps.classified).toHaveBeenCalledWith('cron-survivor-guillotine-provider-nba',expect.objectContaining({status:'success'}))
 })
 it('requires an explicit sport for a historical period',async()=>{
  const response=await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest?season=2026'))
  expect(response.status).toBe(400)
  expect(deps.ingest).not.toHaveBeenCalled()
 })
})

describe('provider evidence for recovery checks', () => {
  it('separates observed player rows, changed rows and removals for each NFL week', async () => {
    const weeks = [
      { week: 14, fetched: 125, changed: 30, removed: 0, complete: false, correctionsReady: false },
      { week: 13, fetched: 1000, changed: 0, removed: 2, complete: true, correctionsReady: true },
    ]
    deps.ingest.mockResolvedValue({ ok: true, sport: 'NFL', season: 2026, snapshots: weeks })
    await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest?sport=NFL'))
    expect(deps.classified).toHaveBeenCalledWith('cron-survivor-guillotine-provider-nfl', expect.objectContaining({
      status: 'success', rowsRead: 1125, rowsWritten: 30,
      metadata: expect.objectContaining({ weeks, feedSeason: 2026, removed: 2 }),
    }))
  })

  it('counts committed NBA writes without duplicating them on the combined job', async () => {
    deps.ingest.mockImplementation(async ({ sport }: { sport: string }) => sport === 'NBA'
      ? { ok: true, sport, games: 6, lines: 39, written: 52, officialRecoveries: [{ gameId: 'game' }] }
      : { ok: true, sport, waitingForWeeks: [14], snapshots: [] })
    await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest'))
    expect(deps.classified).toHaveBeenCalledWith('cron-survivor-guillotine-provider-nba', expect.objectContaining({
      rowsRead: 39, rowsWritten: 52, metadata: expect.objectContaining({ games: 6, officialRecoveries: 1 }),
    }))
    expect(deps.classified).toHaveBeenCalledWith('cron-survivor-guillotine-provider-nfl',
      expect.objectContaining({ status: 'waiting' }))
    expect(deps.classified).toHaveBeenCalledWith('cron-survivor-guillotine-provider', { status: 'success' })
  })

  it.each([
    [{ skipped: 'already_running' }, 'no_work'],
    [{ waitingForRegularSeason: true }, 'waiting'],
    [{ waitingForDates: ['2026-12-13'], written: 0 }, 'waiting'],
  ] as const)('does not label an idle feed as an active success', async (result, status) => {
    deps.ingest.mockResolvedValue({ ok: true, ...result })
    expect((await GET(new NextRequest('http://localhost/api/cron/survivor-guillotine-ingest'))).status).toBe(200)
    for (const suffix of ['', '-nfl', '-nba']) {
      expect(deps.classified).toHaveBeenCalledWith('cron-survivor-guillotine-provider' + suffix, expect.objectContaining({ status }))
    }
  })
})
