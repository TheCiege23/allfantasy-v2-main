/**
 * Texted and emailed codes are limited in the shared store. Counted per process, every deploy handed the
 * whole budget back, and each text is billed to us.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ texts: [] as string[], userId: 'u1' as string | null }))

vi.mock('@/lib/twilio-client', () => ({
  getTwilioClient: async () => ({
    verify: {
      v2: {
        services: () => ({
          verifications: {
            create: async ({ to }: { to: string }) => {
              h.texts.push(to)
              return { sid: 'v' }
            },
          },
          verificationChecks: { create: async () => ({ status: 'pending' }) },
        }),
      },
    },
  }),
}))
vi.mock('@/lib/auth-guard', () => ({
  getSessionAndProfile: async () => ({ userId: h.userId, profile: null, email: 'a@b.co' }),
}))
vi.mock('@/lib/auth/phoneCodeSignIn', () => ({
  startPhoneCodeSignIn: async (to: string) => {
    h.texts.push(to)
    return { ok: true }
  },
}))
vi.mock('@/lib/prisma', () => ({
  prisma: { userProfile: { findUnique: async () => null, update: async () => ({}) } },
}))

import { POST as signupStart } from '@/app/api/auth/phone/signup/start/route'
import { POST as signupCheck } from '@/app/api/auth/phone/signup/check/route'
import { POST as loginStart } from '@/app/api/auth/phone/login/start/route'
import { POST as verifyStart } from '@/app/api/verify/phone/start/route'
import { POST as verifyCheck } from '@/app/api/verify/phone/check/route'
import { __resetSharedRateLimitForTests, __setTcpRedisForTests } from '@/lib/security/sharedRateLimit'

const counts = new Map<string, number>()
const ttls = new Map<string, number>()
const redis = {
  async call(command: string, ...args: (string | number)[]) {
    const key = String(args[0])
    if (command === 'INCR') {
      counts.set(key, (counts.get(key) ?? 0) + 1)
      return counts.get(key)
    }
    if (command === 'EXPIRE') {
      ttls.set(key, Number(args[1]))
      return 1
    }
    return counts.delete(key) ? 1 : 0
  },
}
/** A deploy: the process starts again and remembers nothing. The shared store does not. */
const deploy = () => {
  __resetSharedRateLimitForTests()
  __setTcpRedisForTests(redis)
}

const phone = (n: number) => `+1201555${String(1000 + n)}`

async function post(route: (req: Request) => Promise<Response>, body: Record<string, unknown>, ip = '203.0.113.9') {
  const res = await route(
    new Request('https://www.allfantasy.ai/api/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'cf-connecting-ip': ip },
      body: JSON.stringify(body),
    }),
  )
  return res.status
}

beforeEach(() => {
  vi.stubEnv('TWILIO_VERIFY_SERVICE_SID', 'VA-test')
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
  counts.clear()
  ttls.clear()
  h.texts.length = 0
  h.userId = 'u1'
  deploy()
})

describe('a deploy does not refill a code budget', () => {
  it.each([
    ['sign-up text', signupStart],
    ['sign-in text', loginStart],
    ['add a phone', verifyStart],
  ])('%s', async (_name, route) => {
    for (let i = 0; i < 3; i++) expect(await post(route, { phone: phone(1) })).toBe(200)
    deploy()
    expect(await post(route, { phone: phone(1) })).toBe(429)
    expect(h.texts).toHaveLength(3)
  })

  it.each([
    ['sign-up code', signupCheck],
    ['add-a-phone code', verifyCheck],
  ])('%s guesses', async (_name, route) => {
    for (let i = 0; i < 5; i++) expect(await post(route, { phone: phone(1), code: '000000' })).toBe(400)
    expect([...counts.values()]).toEqual([5])
    deploy()
    expect(await post(route, { phone: phone(1), code: '000000' })).toBe(429)
  })
})

describe('one sender cannot text many numbers', () => {
  it.each([
    ['sign-up', signupStart, 'signup'],
    ['sign-in', loginStart, 'signin'],
  ])('%s stops one address at 10 an hour', async (_name, route, key) => {
    const codes: number[] = []
    for (let i = 0; i < 12; i++) codes.push(await post(route, { phone: phone(i) }))
    expect(codes.filter((c) => c === 200)).toHaveLength(10)
    expect(h.texts).toHaveLength(10)
    expect([...ttls].filter(([k, s]) => k.includes(`${key}-phone-start-ip`) && s === 3600)).toHaveLength(1)
  })

  it('a signed-in account stops at 10 an hour, even from a new address each time', async () => {
    const codes: number[] = []
    for (let i = 0; i < 12; i++) codes.push(await post(verifyStart, { phone: phone(i) }, `203.0.113.${i + 10}`))
    expect(codes.filter((c) => c === 200)).toHaveLength(10)
    h.userId = 'u2'
    expect(await post(verifyStart, { phone: phone(50) }, '203.0.113.99')).toBe(200)
  })
})
