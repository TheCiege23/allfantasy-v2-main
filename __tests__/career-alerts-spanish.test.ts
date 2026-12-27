// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  profiles: [] as Array<{ userId: string; preferredLanguage: string | null }> | null,
  dispatch: vi.fn(async (_n: Record<string, unknown>) => undefined),
  users: [] as string[],
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: h.dispatch }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: vi.fn(async () => h.users.map((userId) => ({ userId }))),
    platformNotification: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    userProfile: {
      findMany: vi.fn(async ({ where }: { where: { userId: { in: string[] } } }) => {
        if (!h.profiles) throw new Error('db down')
        return h.profiles.filter((p) => where.userId.in.includes(p.userId))
      }),
    },
  },
}))

import { detectCareerMilestones } from '@/lib/core-app/careerMilestoneEvents'
import { notifyCareerMilestones } from '@/lib/core-app/careerMilestoneNotify'
import type { StoredCareerProfile } from '@/lib/core-app/careerProfile'
import { careerAlertMessages } from '@/lib/core-app/messages/careerAlerts'
import { notifyWeeklyStories } from '@/lib/core-app/weeklyStoryNotify'
import { missingMessages } from '@/lib/i18n/messages'
import { row } from './core-app/careerFixtures'

const profile = (rows: ReturnType<typeof row>[]) =>
  ({ version: 2, builtAt: '', stamp: '', rows, platforms: ['sleeper'], rosterless: 0, trades: [] }) as unknown as StoredCareerProfile

/** A season that ends as a title and carries the career past a wins mark. */
const past = Array.from({ length: 8 }, (_, i) => row({ key: `p${i}`, leagueName: 'Zz Uno', season: 2017 + i, wins: 12, losses: 2, counted: true, status: 'complete' }))
const live = row({ key: 'now', leagueName: 'Zz Uno', season: 2026, wins: 11, losses: 3, counted: false, status: 'in_season' })
const before = profile([...past, live])
const after = profile([...past, { ...live, counted: true, status: 'complete', isChampion: true }])

beforeEach(() => {
  h.dispatch.mockClear()
  h.profiles = []
  h.users = []
})
const sent = () => h.dispatch.mock.calls.map((c) => c[0] as { title: string; body: string; actionLabel: string; userIds: string[]; dedupePrefix: string })

describe('career milestone alerts', () => {
  it('says the same things in Spanish, under the same keys', () => {
    const en = detectCareerMilestones(before, after)
    const es = detectCareerMilestones(before, after, 'es')
    expect(es.map((e) => e.key)).toEqual(en.map((e) => e.key))
    expect(new Set(en.map((e) => e.kind))).toEqual(new Set(['title', 'award', 'wins']))
    expect(en[0]).toMatchObject({ title: 'You won Zz Uno', body: "2026 champion at 11-3. That's the 1st title of your career." })
    expect(es[0]).toMatchObject({ title: 'Ganaste Zz Uno', body: 'Campeón de 2026 con 11-3. Es el primer título de tu trayectoria.' })
    expect(en.at(-1)).toMatchObject({ title: '100 career wins', body: "You're at 107 wins across every finished season you've played." })
    expect(es.at(-1)).toMatchObject({ title: '100 victorias en tu trayectoria', body: 'Llevas 107 victorias en total, contando todas tus temporadas terminadas.' })
    for (const [i, e] of es.entries()) {
      expect(e.title, e.key).not.toBe(en[i].title)
      expect(`${e.title} ${e.body}`, e.key).not.toMatch(/\b(the|you|your|of|award|season|seasons|wins?|title|bronze|silver)\b/i)
    }
  })

  it('counts a later ring, and leaves out a record that was never read', () => {
    const m = careerAlertMessages.es!
    expect(m.titleBody!(2026, null, 5)).toBe('Campeón de 2026. Es el título n.º 5 de tu trayectoria.')
    expect(careerAlertMessages.en.titleBody(2026, null, 5)).toBe("2026 champion. That's the 5th title of your career.")
  })

  it.each([
    ['es', 'Ganaste Zz Uno', 'Ver tu trayectoria'],
    ['es-MX', 'Ganaste Zz Uno', 'Ver tu trayectoria'],
    ['en', 'You won Zz Uno', 'See your career'],
    [null, 'You won Zz Uno', 'See your career'],
  ])('is sent in the language of the person who gets it (%s)', async (preferredLanguage, title, action) => {
    h.profiles = [{ userId: 'u1', preferredLanguage }]
    expect(await notifyCareerMilestones('u1', before, after)).toBe(3)
    expect(sent()[0]).toMatchObject({ title, actionLabel: action, dedupePrefix: 'career-milestone:title:now' })
  })

  it('still goes out, in English, when the language cannot be read', async () => {
    h.profiles = null
    expect(await notifyCareerMilestones('u1', before, after)).toBe(3)
    expect(sent()[0].title).toBe('You won Zz Uno')
  })
})

describe('the weekly story alert', () => {
  it('sends each person their own language, once', async () => {
    h.users = ['u1', 'u2', 'u3', 'u4']
    h.profiles = [{ userId: 'u2', preferredLanguage: 'es' }, { userId: 'u3', preferredLanguage: 'en' }, { userId: 'u4', preferredLanguage: 'es' }]
    expect(await notifyWeeklyStories(new Date('2026-09-29T14:05:00Z'), new Set(['u4']))).toEqual({ targeted: 4, sent: 4, skipped: 0 })
    expect(sent().map((n) => [n.userIds, n.title, n.actionLabel])).toEqual([
      [['u1', 'u3'], 'Your weekly story is ready', 'Open your story'],
      [['u2'], 'Tu historia semanal está lista', 'Abrir tu historia'],
      [['u4'], 'Tu historia semanal está lista', 'Abrir tu historia'],
    ])
    expect(new Set(sent().map((n) => n.dedupePrefix)).size).toBe(1)
  })

  it('has every alert in Spanish', () => expect(missingMessages(careerAlertMessages, 'es')).toEqual([]))
})
