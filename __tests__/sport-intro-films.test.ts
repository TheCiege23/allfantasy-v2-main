import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SPORT_MEDIA } from '@/lib/create-league-v2/theme'
import { resolveSportLeagueIntro } from '@/lib/league-media/sportLeagueIntros'

const root = (file: string) => path.join(process.cwd(), file)
const publicFile = (url: string) => root(`public${decodeURIComponent(url)}`)
const print = (url: string) => createHash('sha256').update(readFileSync(publicFile(url))).digest('hex')

/** Every word on screen goes through headline(), line() or label(). */
function wordsOf(film: 'hockey' | 'soccer' | 'basketball' | 'baseball'): string {
  const page = readFileSync(root(`scripts/media/league-intros/${film}.html`), 'utf8')
  return [...page.matchAll(/\b(?:headline|line|label)\('([^']+)'/g)].map((m) => m[1]).join(' | ')
}

// It opened on an MLB logo, and its robot wore Nike marks. It played at all three baseball addresses.
const OLD_BASEBALL_CLIP = 'c15dd8d40778737bf0ae615629858aa47c2cb246dcdc18289b178c5d54b767eb'

describe.each([
  // The last column is the film each address used to play: real players' names, invented stats, league and sponsor marks.
  ['hockey', 'NHL', '/media/league-intros/sports/Hockey.mp4', 'b7fe962ae31bf4117839a880982aaf3930e6fe8ddac0af6130357dd9fd1922b2'],
  ['soccer', 'SOCCER', '/media/league-intros/sports/Soccer.mp4', 'e16840134990b4bcbd2c9e78dd48a5775e9fac6fad9dbf32aaabad4de48cd2d3'],
  ['basketball', 'NBA', '/media/create-league/sports/videos/Basketball.mp4', '5d269c558da8c52dbdd7f8683a34993ab1341ef9cc0a605ae5cf7d13e5f9e915'],
  ['baseball', 'MLB', '/media/league-intros/sports/Baseball.mp4', OLD_BASEBALL_CLIP],
] as const)('the %s film', (film, sport, url, old) => {
  const poster = `/media/league-intros/${film}-poster.jpg`
  const page = readFileSync(root(`scripts/media/league-intros/${film}.html`), 'utf8')
  const words = wordsOf(film)

  it('plays at the address every league already stores, with a still of its own', () => {
    expect(resolveSportLeagueIntro({ sport, conceptKey: 'redraft' })).toMatchObject({ video: url, poster })
    expect(print(url)).not.toBe(old)
  })

  it('ships at a sensible size', () => {
    for (const file of [url, poster]) {
      const { size } = statSync(publicFile(file))
      expect(size).toBeGreaterThan(20_000)
      expect(size).toBeLessThan(6_000_000)
    }
  })

  it('says which sport it is, and that there is a draft and a title', () => {
    expect(words).toContain(`Welcome to your | ${film.toUpperCase()} | LEAGUE`)
    expect(words).toContain('DRAFT | YOUR TEAM | Real players, your roster')
    expect(words).toContain('CHASE | THE TITLE')
  })

  it('names no player, league, sponsor, web address or "AI", and gives no number', () => {
    expect(words).not.toMatch(/mcdavid|mackinnon|haaland|bruyne|\bNHL\b|\bNBA\b|\bMLB\b|\bNCAA|major league|world series|premier|draftkings|fanduel|adidas|nike|ccm/i)
    expect(words).not.toMatch(/\.(com|net|ai)\b|\bAI\b|\d/i)
  })

  it('leaves out what some leagues do not have', () => {
    expect(words).not.toMatch(/week|matchup|head.to.head|lineup|playoff|waiver|trade/i)
  })

  it('draws its robot from a cut-out, never from the create-page still, which carries the marks', () => {
    expect(page).toContain(`robot: '/art/${film}.webp'`)
    expect(page).not.toMatch(/sports\/thumbnail|sports\/videos/)
  })
})

it('writes ALLFANTASY and nothing else on the arena boards', () => {
  const drawing = readFileSync(root('scripts/media/league-intros/sports.js'), 'utf8')
  expect([...new Set([...drawing.matchAll(/\bfillText\('([^']*)'/g)].map((m) => m[1]))]).toEqual(['ALLFANTASY'])
})

describe.each(['NBA', 'NCAAB'])('the %s create page tile', (sport) => {
  // The tile lays its own title and description over its clip, so the intro's big words would sit right behind them.
  it('plays the wordless cut of the basketball film, not the league intro and not the old clip', () => {
    const { video } = SPORT_MEDIA[sport]
    expect(readFileSync(root('scripts/media/league-intros/render.mjs'), 'utf8')).toContain(`'basketball-tile': { page: 'basketball', out: ['${video.slice(1)}']`)
    expect(print(video)).not.toBe(print('/media/create-league/sports/videos/Basketball.mp4'))
    expect(print(video)).not.toBe('5d269c558da8c52dbdd7f8683a34993ab1341ef9cc0a605ae5cf7d13e5f9e915')
    expect(statSync(publicFile(video)).size).toBeLessThan(6_000_000)
  })
})

describe('the baseball create page tile', () => {
  const { video, fallback, poster } = SPORT_MEDIA.MLB

  it('plays the wordless cut at both of its addresses, not the league intro and not the old clip', () => {
    expect(readFileSync(root('scripts/media/league-intros/render.mjs'), 'utf8')).toContain(`'baseball-tile': { page: 'baseball', out: ['${video.slice(1)}', '${fallback!.slice(1)}']`)
    expect(print(video)).toBe(print(fallback!))
    expect(print(video)).not.toBe(print('/media/league-intros/sports/Baseball.mp4'))
    expect(print(video)).not.toBe(OLD_BASEBALL_CLIP)
    expect(statSync(publicFile(video)).size).toBeLessThan(6_000_000)
  })

  it('shows the picture without the MLB logo and the Nike marks, at both of its addresses', () => {
    expect(print(poster!)).toBe(print('/Baseball.png'))
    expect(print(poster!)).not.toBe('c450008d6b2e60f213acf37fc9dd23c9c0f98c4d49a4892adc6aeecd041faf99')
  })
})
