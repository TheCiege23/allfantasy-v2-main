/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import PiratePage, { generateMetadata, generateStaticParams } from '@/app/league-types/[type]/page'
import { PublicPirateDemo } from '@/components/pirate/PublicPirateDemo'
import { DEMO_WEEK, publicPirateWeek } from '@/lib/pirate/publicDemo'

vi.mock('@/components/navigation/HomeTopNav', () => ({ default: () => null }))
vi.mock('@/components/landing/SeoLandingFooter', () => ({ default: () => null }))
vi.mock('@/components/seo/BlogGuideLinks', () => ({ default: () => null }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('renders a playable, discoverable Pirate example on the canonical page before hydration', async () => {
  const props = { params: Promise.resolve({ type: 'pirate' }) }
  expect(generateStaticParams()).toContainEqual({ type: 'pirate' })
  const meta = await generateMetadata(props)
  expect(JSON.stringify(meta.title)).toContain('Pirate Fantasy League Demo')
  expect(meta.description).toContain('without signing in')
  expect(String(meta.alternates?.canonical)).toMatch(/\/league-types\/pirate$/)
  expect(JSON.stringify(meta.openGraph)).toContain('pirate-hero')
  expect(JSON.stringify(meta.twitter)).toContain('pirate-hero')
  const html = renderToStaticMarkup(await PiratePage(props))
  expect(html).toContain('href="#demo"')
  expect(html).toContain('id="demo"')
  expect(html).toContain('Protect players')
  expect(html).toContain('Black Pearl Ballers')
  expect(html).toContain('131.64')
  expect(html).toContain('FAQPage')
  expect(html).toContain('BreadcrumbList')
  expect(html).toContain('/demo/formats/pirate')
  expect(html).not.toContain('/core?league=')
})

it('pairs every team once per week and reconciles scores, records and season totals', () => {
  const totals = new Map<string, number>()
  const wins = new Map<string, number>()
  for (let week = 1; week <= DEMO_WEEK; week++) {
    const { teams, games } = publicPirateWeek(week)
    expect(games).toHaveLength(4)
    expect(new Set(games.flat()).size).toBe(8)
    for (const game of games) {
      const [a, b] = game.map(id => teams.find(t => t.id === id)!)
      const winner = a!.points! > b!.points! ? a! : b!
      wins.set(winner.id, (wins.get(winner.id) ?? 0) + 1)
    }
    for (const t of teams) {
      const n = wins.get(t.id) ?? 0
      expect(t.record).toBe(n + '–' + (week - n))
      expect(t.starters).toHaveLength(7)
      expect(t.starters.reduce((sum, p) => sum + p.points!, 0)).toBeCloseTo(t.points!, 2)
      totals.set(t.id, (totals.get(t.id) ?? 0) + t.points!)
      expect(t.seasonPoints).toBeCloseTo(totals.get(t.id)!, 2)
    }
  }
  expect(() => publicPirateWeek(0)).toThrow(RangeError)
})

it('lets a visitor explore past scores and replay a claim without a league request', async () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }))
  render(<PublicPirateDemo />)
  fireEvent.change(screen.getByLabelText('Scoreboard week'), { target: { value: '2' } })
  expect(screen.queryByText('Try a steal')).toBeNull()
  await click('Play Week 6')
  await click(/Jolly Rogers.*Tide Runners/)
  expect(screen.queryByText('Try a steal')).toBeNull()
  await click('Back to my matchup')
  await click('Protect players')
  await click('Lock Josh Allen')
  await click('Save protections')
  await click('Choose your steal')
  expect((await screen.findByRole('button', { name: /Lamar Jackson/ })).hasAttribute('disabled')).toBe(true)
  await click(/Breece Hall/)
  await click('Send claim')
  await click('Finish preview')
  expect(screen.getByRole('status').textContent).toContain('Breece Hall')
  await click('Play again')
  expect(screen.getByText('Try a steal')).toBeTruthy()
  expect(request).not.toHaveBeenCalled()
})
