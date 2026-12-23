import { describe, expect, it } from 'vitest'
import {
  detectPromotion,
  isResultSpoiler,
  selectWrestlingStories,
  wrestlingOutlet,
  wrestlingStoryKey,
} from '@/lib/wrestling/wrestlingNewsRules'

const NOW = new Date('2026-12-21T20:00:00Z')
const article = (title: string, over: Partial<{ description: string | null; url: string; publishedAt: string | null; source: string | null }> = {}) => ({
  title,
  description: null,
  url: 'https://www.espn.com/wwe/story/_/id/1',
  source: 'ESPN',
  publishedAt: '2026-12-21T19:00:00Z',
  ...over,
})

describe('detectPromotion', () => {
  it('names WWE from the promotion, its shows and its big events', () => {
    for (const t of ['WWE signs new deal', 'SmackDown lineup set', 'WrestleMania 43 venue named', 'Royal Rumble entrants', 'NXT star called up', 'Monday Night Raw moves to Netflix'])
      expect(detectPromotion(t), t).toBe('WWE')
  })
  it('names AEW', () => {
    expect(detectPromotion('AEW Dynamite moves nights')).toBe('AEW')
    expect(detectPromotion('All Elite Wrestling announces tour')).toBe('AEW')
  })
  it('is null for anything else, including words that only look like a show', () => {
    expect(detectPromotion('Chiefs beat the Raiders')).toBeNull()
    expect(detectPromotion('Raw talent on display at the combine')).toBeNull()
    expect(detectPromotion('Penn State wrestling wins dual meet')).toBeNull()
  })
})

describe('isResultSpoiler', () => {
  it('flags a headline that gives away who won', () => {
    for (const t of [
      'Cody Rhodes retains at WrestleMania',
      'Rhea Ripley wins the Royal Rumble',
      'New WWE champion crowned on Raw',
      'AEW Dynamite results: title change in main event',
      'WWE SmackDown recap and grades',
      'Gunther defeats Sami Zayn',
    ])
      expect(isResultSpoiler(t), t).toBe(true)
  })
  it('flags a spoiler hidden in the summary when the headline is clean', () => {
    expect(isResultSpoiler('What happened at SummerSlam', 'Roman Reigns beat Jey Uso in the main event.')).toBe(true)
  })
  it('lets plain news through', () => {
    expect(isResultSpoiler('WWE announces WrestleMania 43 host city', 'The event heads to New Orleans.')).toBe(false)
    expect(isResultSpoiler('AEW signs former WWE star to multi-year deal')).toBe(false)
  })
})

describe('outlet and key', () => {
  it('keeps trusted outlets and their subdomains only', () => {
    expect(wrestlingOutlet('https://www.cbssports.com/wwe/news/x')).toBe('cbssports.com')
    expect(wrestlingOutlet('https://sports.yahoo.com/wwe-x')).toBe('yahoo.com')
    expect(wrestlingOutlet('https://wrestling-rumours.example/x')).toBeNull()
    expect(wrestlingOutlet('not a url')).toBeNull()
  })
  it('one key per headline, whatever the punctuation or outlet', () => {
    expect(wrestlingStoryKey('WWE: Raw moves to Netflix!')).toBe(wrestlingStoryKey('wwe raw moves to netflix'))
  })
})

describe('selectWrestlingStories', () => {
  it('keeps a fresh WWE story from a trusted outlet and marks spoilers', () => {
    const out = selectWrestlingStories(
      [article('WWE announces WrestleMania 43 host city'), article('Cody Rhodes retains at WWE Survivor Series', { url: 'https://www.cbssports.com/wwe/news/2' })],
      NOW,
    )
    expect(out.map((s) => [s.promotion, s.spoiler])).toEqual([
      ['WWE', false],
      ['WWE', true],
    ])
  })
  it('drops stale, undated, future-dated, untrusted, off-topic and clickbait stories', () => {
    const out = selectWrestlingStories(
      [
        article('WWE stale news', { publishedAt: '2026-12-21T12:00:00Z' }),
        article('WWE undated news', { publishedAt: null }),
        article('WWE future news', { publishedAt: '2026-12-22T09:00:00Z' }),
        article('WWE rumour mill', { url: 'https://rumours.example/x' }),
        article('Chiefs clinch the division'),
        article('WWE WrestleMania predictions'),
      ],
      NOW,
    )
    expect(out).toEqual([])
  })
  it('one story per headline across outlets', () => {
    const out = selectWrestlingStories(
      [article('AEW signs new TV deal'), article('AEW signs new TV deal', { url: 'https://www.si.com/wrestling/x' })],
      NOW,
    )
    expect(out).toHaveLength(1)
  })
})
