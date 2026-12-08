import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('server-only', () => ({}))

const xaiResponsesJsonMock = vi.hoisted(() => vi.fn())
const reportProviderFailure = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ai-orchestration/providerOutageAlert', () => ({ reportProviderFailure }))

vi.mock('@/lib/xai-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/xai-client')>('@/lib/xai-client')
  return {
    ...actual,
    xaiResponsesJson: xaiResponsesJsonMock,
  }
})

import {
  answerSportsQuestionFromSearch,
  isSearchableSportsQuestion,
  stripMarkdown,
} from '@/lib/ai/liveSportsAnswer'

/** An xAI Responses payload carrying text plus `url_citation` annotations. */
function payload(text: string, urls: Array<{ url: string; title?: string }>) {
  return {
    ok: true as const,
    status: 200,
    json: {
      output: [
        {
          type: 'message',
          content: [
            {
              type: 'output_text',
              text,
              annotations: urls.map((u) => ({
                type: 'url_citation',
                url_citation: { url: u.url, title: u.title },
              })),
            },
          ],
        },
      ],
    },
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  // These cases are the GROK path; with an Anthropic key the search runs on Claude instead.
  vi.stubEnv('ANTHROPIC_API_KEY', '')
})

describe('isSearchableSportsQuestion', () => {
  it('accepts a public factual question', () => {
    expect(isSearchableSportsQuestion('how many HRs were hit in the majors yesterday?')).toBe(true)
    expect(isSearchableSportsQuestion('when does the college football season start?')).toBe(true)
  })

  /*
   * ⚠ THE IMPORTANT EXCLUSION. A web search knows nothing about this user's
   * roster or scoring settings, so an advice answer built from it would read
   * exactly like a grounded recommendation while being based on somebody
   * else's rankings. Advice stays on the pipeline that has the league.
   */
  it('refuses advice questions, which search cannot honestly answer', () => {
    for (const q of [
      'who should I start this week?',
      'should I trade for Bijan Robinson?',
      'who is on waivers to pick up?',
      'is it worth dropping my kicker?',
      'start or sit Josh Allen?',
    ]) {
      expect(isSearchableSportsQuestion(q), q).toBe(false)
    }
  })

  it('ignores empty and trivially short input', () => {
    expect(isSearchableSportsQuestion('')).toBe(false)
    expect(isSearchableSportsQuestion('hi')).toBe(false)
  })
})

describe('stripMarkdown', () => {
  /*
   * The exact first live answer, which rendered its asterisks and brackets
   * literally because the chat bubble is plain text.
   */
  it('cleans the real answer that shipped with markdown showing', () => {
    expect(
      stripMarkdown(
        '**32 home runs** were hit in MLB on August 26, 2026 (across 15 games).[[1]](https://livehomeruns.com/)',
      ),
    ).toBe('32 home runs were hit in MLB on August 26, 2026 (across 15 games).')
  })

  /*
   * ⚠ NOT COSMETIC. xAI returns citation annotations with start_index and
   * end_index both zero, so nothing maps a source to the sentence it supports.
   * A [1] pinned to a number asserts exactly that mapping.
   */
  it('removes inline citation markers, which claim an attribution we cannot make', () => {
    expect(stripMarkdown('The Yankees won 6-2.[1] The Mets lost.[2]')).toBe(
      'The Yankees won 6-2. The Mets lost.',
    )
  })

  it('keeps link text and drops the URL', () => {
    expect(stripMarkdown('See [the box score](https://example.com/box) for detail.')).toBe(
      'See the box score for detail.',
    )
  })

  it('handles bold, italic, headings and bullets', () => {
    expect(stripMarkdown('## Results\n- **Alpha** beat *Beta*\n- Gamma drew')).toBe(
      'Results\nAlpha beat Beta\nGamma drew',
    )
  })

  /* Ordinary prose must survive untouched — including lone asterisks. */
  it('leaves plain text alone', () => {
    const plain = 'There were 41 home runs across MLB on August 26, 2026.'
    expect(stripMarkdown(plain)).toBe(plain)
    expect(stripMarkdown('2 * 3 = 6')).toBe('2 * 3 = 6')
  })
})

describe('answerSportsQuestionFromSearch', () => {
  it('returns the answer with its sources when the search cited something', async () => {
    xaiResponsesJsonMock.mockResolvedValue(
      payload('There were 41 home runs hit across MLB on August 26, 2026.', [
        { url: 'https://www.mlb.com/scores/2026-08-26', title: 'MLB Scores' },
      ]),
    )

    const result = await answerSportsQuestionFromSearch(
      'how many HRs were hit in the majors yesterday?',
    )

    expect(result?.text).toContain('41 home runs')
    expect(result?.citations).toEqual([
      { label: 'MLB Scores', url: 'https://www.mlb.com/scores/2026-08-26' },
    ])
  })

  /*
   * ⚠ THE GATE, AND THE WHOLE REASON THIS PATH IS ALLOWED TO EXIST. Confident
   * prose with no source is the model answering from memory — indistinguishable
   * from the hallucination the refusals exist to prevent. It gets discarded so
   * the caller keeps its honest refusal.
   */
  it('discards a confident answer that cites nothing', async () => {
    xaiResponsesJsonMock.mockResolvedValue(
      payload('There were definitely 41 home runs hit yesterday.', []),
    )

    expect(
      await answerSportsQuestionFromSearch('how many HRs were hit in the majors yesterday?'),
    ).toBeNull()
  })

  it('falls back to the hostname when a citation has no title', async () => {
    xaiResponsesJsonMock.mockResolvedValue(
      payload('Week 1 starts September 3.', [{ url: 'https://www.espn.com/nfl/schedule' }]),
    )

    const result = await answerSportsQuestionFromSearch('when does the NFL season start?')

    expect(result?.citations[0]).toEqual({
      label: 'espn.com',
      url: 'https://www.espn.com/nfl/schedule',
    })
  })

  it('de-duplicates repeated source URLs', async () => {
    xaiResponsesJsonMock.mockResolvedValue(
      payload('Something happened.', [
        { url: 'https://example.com/a', title: 'A' },
        { url: 'https://example.com/a', title: 'A again' },
        { url: 'https://example.com/b', title: 'B' },
      ]),
    )

    const result = await answerSportsQuestionFromSearch('what was the final score last night?')

    expect(result?.citations.map((c) => c.url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ])
  })

  it('drops non-http citation values rather than rendering them', async () => {
    xaiResponsesJsonMock.mockResolvedValue(
      payload('Something happened.', [
        { url: 'javascript:alert(1)', title: 'bad' },
        { url: 'https://example.com/ok', title: 'ok' },
      ]),
    )

    const result = await answerSportsQuestionFromSearch('what was the final score last night?')

    expect(result?.citations).toEqual([{ label: 'ok', url: 'https://example.com/ok' }])
  })

  /* Every failure is the same outcome: the caller keeps its refusal. */
  it('returns null on a provider error', async () => {
    xaiResponsesJsonMock.mockResolvedValue({ ok: false, status: 503, details: 'no key' })
    expect(await answerSportsQuestionFromSearch('how many HRs yesterday?')).toBeNull()
  })

  it('returns null when the provider throws, including a disabled kill switch', async () => {
    xaiResponsesJsonMock.mockRejectedValue(new Error('AI provider spend is disabled'))
    expect(await answerSportsQuestionFromSearch('how many HRs yesterday?')).toBeNull()
  })

  it('returns null on empty text even if sources came back', async () => {
    xaiResponsesJsonMock.mockResolvedValue(
      payload('   ', [{ url: 'https://example.com/a', title: 'A' }]),
    )
    expect(await answerSportsQuestionFromSearch('how many HRs yesterday?')).toBeNull()
  })

  it('never calls the provider for an advice question', async () => {
    expect(await answerSportsQuestionFromSearch('who should I start at flex?')).toBeNull()
    expect(xaiResponsesJsonMock).not.toHaveBeenCalled()
  })

  /* Recency questions get X search as well; the rest stay on web only. */
  it('adds X search only when the question is about right now', async () => {
    xaiResponsesJsonMock.mockResolvedValue(
      payload('ok', [{ url: 'https://example.com/a', title: 'A' }]),
    )

    await answerSportsQuestionFromSearch('what is the live score right now?')
    const withRecency = xaiResponsesJsonMock.mock.calls[0][0].tools.map((t: any) => t.type)
    expect(withRecency).toContain('x_search')

    xaiResponsesJsonMock.mockClear()
    await answerSportsQuestionFromSearch('when does the college football season start?')
    const withoutRecency = xaiResponsesJsonMock.mock.calls[0][0].tools.map((t: any) => t.type)
    expect(withoutRecency).toEqual(['web_search'])
  })
})

describe('an xAI failure on the live search path', () => {
  it('is reported to the owner, and the caller still gets null', async () => {
    reportProviderFailure.mockClear()
    xaiResponsesJsonMock.mockResolvedValue({
      ok: false,
      status: 403,
      details: 'Your team has either used all available credits or reached its monthly spending limit.',
    })
    const answer = await answerSportsQuestionFromSearch('how many HRs were hit in the majors yesterday?')
    expect(answer).toBeNull()
    expect(reportProviderFailure).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'grok', status: 403, surface: 'chimmy_live_search' }),
    )
  })
})


describe('public event search evidence', () => {
  it('provides event-specific verification rules and sends only a public search', async () => {
    xaiResponsesJsonMock.mockResolvedValue(payload('La liga aprobó la venta el 5 de abril.', [
      { url: 'https://www.nba.com/news/ownership-announcement', title: 'NBA' },
    ]))
    const result = await answerSportsQuestionFromSearch('¿Quién es el dueño de un equipo de la NBA ahora?', {
      event: 'ownership', locale: 'es',
    })
    expect(result?.text).toContain('aprobó la venta')
    const options = xaiResponsesJsonMock.mock.calls[0][0]
    expect(options.tools).toEqual([{ type: 'web_search' }])
    expect(options.messages[0].content).toContain('approval, and completed sale')
    expect(options.messages[0].content).toContain('Respond in Spanish')
  })

  it('discards a no-evidence response even when it has consulted a source', async () => {
    xaiResponsesJsonMock.mockResolvedValue(payload('NO_VERIFIED_SPORTS_EVENT', [
      { url: 'https://www.mlb.com/news/unrelated-result', title: 'MLB' },
    ]))
    await expect(answerSportsQuestionFromSearch('Which MLB club signed the player?', { event: 'transaction', locale: 'en' })).resolves.toBeNull()
  })

  it('does not send a private or fantasy question to an event search', async () => {
    const answer = await answerSportsQuestionFromSearch('Who owns a team in our private NBA fantasy league?', {
      event: 'ownership', locale: 'en',
    })
    expect(answer).toBeNull()
    expect(xaiResponsesJsonMock).not.toHaveBeenCalled()
  })
})
