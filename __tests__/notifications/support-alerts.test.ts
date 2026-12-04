// @vitest-environment node
/**
 * lib/notifications/supportAlerts.ts + appSource.ts — support@ alerts for subscriptions, and
 * the website / iPhone app / Android app label on signups.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { sendMock, findUniqueMock } = vi.hoisted(() => ({
  sendMock: vi.fn(async (_msg: { to: string; subject: string; html: string }) => ({ data: { id: 'm1' }, error: null })),
  findUniqueMock: vi.fn(async (): Promise<{ email: string | null; username: string | null } | null> => ({ email: 'fan@example.com', username: 'fan1' })),
}))

vi.mock('@/lib/resend-client', () => ({
  getResendClient: () => ({ client: { emails: { send: sendMock } }, fromEmail: 'AllFantasy <noreply@example.test>' }),
  resendSendError: (r: { error?: { message?: string } | null }) => r?.error?.message ?? null,
}))
vi.mock('@/lib/prisma', () => ({ prisma: { appUser: { findUnique: findUniqueMock } } }))

const { notifySupportOfSubscription, planNameForStripePrice, planNameForSku, formatUsdCents, SUPPORT_ALERT_EMAIL } = await import('@/lib/notifications/supportAlerts')
const { appSourceFrom } = await import('@/lib/notifications/appSource')

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllEnvs())

describe('notifySupportOfSubscription', () => {
  it('emails support@ with the member, the plan and the store', async () => {
    const ok = await notifySupportOfSubscription({ kind: 'started', store: 'stripe', userId: 'u1', plan: 'AF Pro Monthly', amount: '$9.99' })
    expect(ok).toBe(true)
    expect(findUniqueMock).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'u1' } }))
    const msg = sendMock.mock.calls[0]![0]
    expect(msg.to).toBe(SUPPORT_ALERT_EMAIL)
    expect(msg.to).toBe('support@allfantasy.ai')
    expect(msg.subject).toBe('New subscription: fan1, AF Pro Monthly (Website (Stripe))')
    expect(msg.html).toContain('fan@example.com')
    expect(msg.html).toContain('$9.99')
  })

  it.each([
    ['cancel_requested', 'Subscription canceled'],
    ['resumed', 'Cancellation undone'],
    ['ended', 'Subscription ended'],
    ['refunded', 'Subscription refunded'],
  ] as const)('%s reads as "%s"', async (kind, heading) => {
    await notifySupportOfSubscription({ kind, store: 'apple', userId: 'u1', plan: 'AF Pro Yearly' })
    expect(sendMock.mock.calls[0]![0].subject.startsWith(`${heading}: fan1`)).toBe(true)
    expect(sendMock.mock.calls[0]![0].subject).toContain('(App Store)')
  })

  it('a cancellation says how long the plan stays active, and why', async () => {
    await notifySupportOfSubscription({
      kind: 'cancel_requested', store: 'stripe', userId: 'u1', plan: 'AF Pro Monthly',
      accessUntil: new Date('2027-01-05T12:00:00Z'), reason: 'too expensive: going back to Sleeper',
    })
    const html = sendMock.mock.calls[0]![0].html
    expect(html).toContain('Still active until')
    expect(html).toContain('2027-01-05')
    expect(html).toContain('too expensive: going back to Sleeper')
  })

  it('still sends when the buyer is not linked to an account yet (a new Google Play purchase)', async () => {
    await notifySupportOfSubscription({ kind: 'started', store: 'google_play', userId: null, plan: 'AF Pro Monthly' })
    expect(findUniqueMock).not.toHaveBeenCalled()
    expect(sendMock.mock.calls[0]![0].html).toContain('not linked to an account yet')
    expect(sendMock.mock.calls[0]![0].subject).toContain('(Google Play)')
  })

  it('never throws: a failed user lookup or mailer still resolves', async () => {
    findUniqueMock.mockRejectedValueOnce(new Error('db down'))
    await expect(notifySupportOfSubscription({ kind: 'ended', store: 'stripe', userId: 'u1' })).resolves.toBe(true)
    sendMock.mockRejectedValueOnce(new Error('resend down'))
    await expect(notifySupportOfSubscription({ kind: 'ended', store: 'stripe', userId: 'u1' })).resolves.toBe(false)
  })

  it('leaves empty fields out instead of printing blanks', async () => {
    await notifySupportOfSubscription({ kind: 'ended', store: 'stripe', userId: 'u1', plan: 'AF Pro Monthly' })
    const html = sendMock.mock.calls[0]![0].html
    expect(html).not.toContain('Reason given')
    expect(html).not.toContain('Amount')
  })
})

describe('plan names and amounts', () => {
  it('names a plan from its Stripe price id through the price env vars', () => {
    vi.stubEnv('STRIPE_PRICE_AF_PRO_MONTHLY', 'price_test_pro_monthly')
    expect(planNameForStripePrice('price_test_pro_monthly')).toBe('AF Pro Monthly')
    expect(planNameForStripePrice('price_unknown')).toBeNull()
    expect(planNameForStripePrice(null)).toBeNull()
  })

  it('names a plan from a SKU / store product id, falling back to the raw id', () => {
    expect(planNameForSku('af_pro_yearly')).toBe('AF Pro Yearly')
    expect(planNameForSku('something_new')).toBe('something_new')
    expect(planNameForSku(null)).toBeNull()
  })

  it('formats cents, and a $0 first invoice as a free trial', () => {
    expect(formatUsdCents(999)).toBe('$9.99')
    expect(formatUsdCents(0)).toBe('Free trial ($0.00)')
    expect(formatUsdCents(null)).toBeNull()
  })
})

describe('appSourceFrom', () => {
  it('reads the iOS app from its User-Agent marker', () => {
    expect(appSourceFrom({ userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit AllFantasyiOS AFIAP', appCookie: null })).toBe('ios_app')
  })
  it('reads the Android app from the af_app cookie', () => {
    expect(appSourceFrom({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131', appCookie: 'android' })).toBe('android_app')
  })
  it('is the website otherwise, including plain mobile Safari and Chrome', () => {
    expect(appSourceFrom({ userAgent: 'Mozilla/5.0 (iPhone) Safari', appCookie: undefined })).toBe('web')
    expect(appSourceFrom({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131', appCookie: 'something' })).toBe('web')
    expect(appSourceFrom({ userAgent: null, appCookie: null })).toBe('web')
  })
})
