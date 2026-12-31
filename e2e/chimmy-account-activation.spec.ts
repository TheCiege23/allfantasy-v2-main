import { test, expect } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { randomUUID, createHash } from 'node:crypto'
import bcrypt from 'bcryptjs'

// Run only on the disposable PostgreSQL instance from the onboarding CI job.
// Never point this fixture at a deployed service or a developer's regular data.
const isCiDatabase = (value?: string) => {
  if (!value) return false
  const url = new URL(value)
  return url.hostname === '127.0.0.1' && url.port === '5432' && url.pathname === '/allfantasy_ci'
}
const sports = ['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'] as const
const tiers = ['free', 'pro', 'war_room', 'commissioner', 'supreme', 'wallet'] as const
test.describe('Chimmy account activation @db', () => {
  test.skip(!isCiDatabase(process.env.DATABASE_URL) || !isCiDatabase(process.env.DIRECT_URL) || !process.env.CI,
    'Requires the disposable onboarding database')
  test.describe.configure({ mode: 'default', retries: 0 })
  let db: PrismaClient
  const run = randomUUID().slice(0, 8)
  test.beforeAll(async () => {
    db = new PrismaClient()
    const startTime = new Date()
    for (const sport of sports) {
      await db.sportsGame.create({ data: {
        sport, startTime, status: 'scheduled', homeTeam: 'Home ' + run, awayTeam: 'Away ' + run,
        source: 'chimmy_ci', externalId: run, expiresAt: new Date(Date.now() + 3600000),
      } })
    }
  })
  test.afterAll(async () => { await db?.$disconnect() })
  for (const [i, tier] of tiers.entries()) {
    test(tier + ' signs in, reads only its wallet, and gets seven sport counts without a debit', async ({ request, baseURL }) => {
      test.setTimeout(240000)
      expect(new URL(baseURL!).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/)
      const password = randomUUID() + 'Qa!'
      const username = 'chim' + run + i
      const paid = tier !== 'free' && tier !== 'wallet'
      const limit = paid ? 100 : 2
      const used = [0, 99, 0, 100, 1, 2][i]
      const balance = [0, 40, 21, 0, 32, 90][i]
      const now = new Date()
      const day = new Date(now.toISOString().slice(0, 10) + 'T00:00:00Z')
      const tomorrow = new Date(+day + 86400000)
      const { id } = await db.appUser.create({ data: {
        username, email: username + '@example.invalid', emailVerified: now,
        passwordHash: await bcrypt.hash(password, 10), passwordSetAt: now,
      } })
      await db.userProfile.create({ data: { userId: id, timezone: 'UTC', ageConfirmedAt: now, onboardingCompletedAt: now } })
      if (paid) await db.adminSubscriptionGrant.create({ data: {
        userId: id, tier, expiresAt: tomorrow, grantedByAdminId: 'ci', grantedByEmail: 'ci@example.invalid',
      } })
      await db.userTokenBalance.create({ data: { userId: id, balance } })
      const endpoint = (paid ? 'chimmy_plan:' : 'chimmy_free:') + createHash('sha256').update(id).digest('hex').slice(0, 20)
      const counter = await db.apiRateLimitRecord.create({ data: {
        provider: 'ai_daily', endpoint, callsMade: used, callsLimit: limit, windowStart: day, windowEnd: tomorrow,
      } })
      const path = '/api/chat/chimmy'
      expect((await request.get(path, { timeout: 120000 })).status()).toBe(401)
      const { csrfToken } = await (await request.get('/api/auth/csrf')).json()
      await request.post('/api/auth/callback/credentials', {
        form: { login: username, password, csrfToken, json: 'true', callbackUrl: baseURL! }, maxRedirects: 0,
      })
      expect((await (await request.get('/api/auth/session')).json()).user?.id).toBe(id)
      const ask = async (message: string, fields: Record<string, string> = {}, status = 200) => {
        const res = await request.post(path, { multipart: { message, ...fields }, headers: { origin: baseURL!, ...(fields.requestId ? { 'x-chimmy-request-id': fields.requestId } : {}) }, timeout: 90000 })
        expect(res.status(), message).toBe(status)
        return res.json()
      }
      const mine = await ask('Show my token balance')
      expect(mine).toMatchObject({ tokenSpend: null, source: 'chimmy_read', meta: { free: true, readStatus: 'answered' } })
      expect(mine.response).toContain(`Balance ${balance} tokens.`)
      expect(mine.response).toContain(`${limit - used} of ${limit} included answers left`)
      const shared = await ask('Show my token balance', { chimmyVisibility: 'public' })
      expect(shared.meta.readStatus).toBe('blocked')
      expect(shared.response).not.toContain('Balance ')
      for (const sport of sports) {
        const res = await ask('How many ' + sport + ' games today?')
        expect(res).toMatchObject({ tokenSpend: null, helpTopic: 'schedule', meta: { free: true } })
        expect(res.response).toMatch(new RegExp(sport + ' • [1-9]'))
      }
      // Split the seven sports among the six accounts. A foreign league must
      // leave no sync metadata in a personal connected-accounts answer.
      for (const sport of sports.filter((_, n) => n % tiers.length === i)) {
        // Exercise score freshness through the signed-in HTTP route. Both rows
        // are on the same feed. A new observation must not refresh the old one.
        const observed = new Date()
        for (const stale of [false, true]) {
          await db.sportsGame.create({ data: {
            sport, source: 'espn', externalId: randomUUID(), startTime: observed,
            homeTeam: (stale ? 'Frozen ' : 'Active ') + sport,
            awayTeam: 'Visitor ' + sport + (stale ? ' B' : ' A'),
            homeScore: stale ? 99 : 8, awayScore: 7, status: 'live',
            fetchedAt: new Date(+observed - (stale ? 3600000 : 0)), expiresAt: tomorrow,
          } })
        }
        const score = await ask('Which ' + sport + ' games are live right now?')
        expect(score.response).toContain('Active ' + sport)
        expect(score.response).toContain('7-8')
        expect(score.response).not.toContain('Frozen ')
        expect(score.tokenSpend).toBeNull()
        const outsider = await db.appUser.create({ data: { username: 'other' + run + sport } })
        for (const owner of [id, outsider.id]) {
          const league = await db.league.create({ data: {
            tenantId: 'allfantasy', userId: owner, sport, name: 'QA ' + sport,
            platform: 'allfantasy', platformLeagueId: randomUUID(),
          } })
          const answer = await ask('Show my connected accounts', { leagueId: league.id })
          expect(answer.meta.readStatus).toBe('answered')
          expect(answer.response.includes('Selected league')).toBe(owner === id)
          expect(answer.tokenSpend).toBeNull()
        }
      }
      const fields = { assistantMode: 'fast_take', analysisPreviewVersion: '1', requestId: randomUUID() }
      const question = 'When is the NFL draft?'
      const preview = await ask(question, fields, 409)
      const replay = await ask(question, fields, 409)
      expect(replay.analysisPreview).toEqual(preview.analysisPreview)
      const conflict = await ask('When is the NHL draft?', fields, 409)
      expect(conflict.code).toBe('chimmy_request_conflict')
      expect(preview.analysisPreview).toMatchObject({
        access: used < limit ? 'daily_answer' : 'tokens', dailyRemaining: limit - used, dailyLimit: limit,
      })
      if (used === limit) {
        expect(preview.analysisPreview.tokenCost).toBeGreaterThan(0)
        expect(preview.analysisPreview.canUnlock).toBe(balance >= preview.analysisPreview.tokenCost)
        // No real provider calls. An empty wallet cannot unlock a valid quote,
        // and a funded wallet cannot be debited without a matching quote.
        const rejected = await ask(question, {
          ...fields, confirmTokenSpend: 'true', analysisUnlock: 'true',
          tokenQuote: balance === 0 ? preview.analysisPreview.quote : '',
        }, 409)
        expect(rejected.code).toBe('token_confirmation_required')
        expect(rejected.meta.tokenSpend).toBeNull()
      }
      expect((await db.userTokenBalance.findUniqueOrThrow({ where: { userId: id } })).balance).toBe(balance)
      expect((await db.apiRateLimitRecord.findUniqueOrThrow({ where: { id: counter.id } })).callsMade).toBe(used)
    })
  }
})
