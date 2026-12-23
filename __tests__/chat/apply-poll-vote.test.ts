import { describe, expect, it } from 'vitest'

import { applyPollVote } from '@/lib/chat-core/messagePolls'

/*
 * The one vote rule, shared by the server (league chat, DMs, huddles) and by the drawer's instant
 * update. If the two disagreed, a tap would show one result and the saved poll another.
 */

const poll = (extra: Record<string, unknown> = {}) => ({
  question: 'Who wins this trade?',
  options: [
    { id: 'a', text: 'Pickens side', votes: ['sam'] },
    { id: 'b', text: 'The 2026 1st', votes: [] },
    { id: 'c', text: 'Dead even', votes: ['jo'] },
  ],
  ...extra,
})

const votes = (outcome: ReturnType<typeof applyPollVote>) => {
  if (!outcome.ok) throw new Error(`expected a saved vote, got ${outcome.reason}`)
  return (outcome.poll.options as Array<{ id: string; votes: string[] }>).map((o) => `${o.id}:${o.votes.join('+')}`)
}

describe('applyPollVote', () => {
  it('records a first vote and leaves everyone else where they were', () => {
    expect(votes(applyPollVote(poll(), 'b', 'me'))).toEqual(['a:sam', 'b:me', 'c:jo'])
  })

  it('moves a vote: one person, one choice', () => {
    const first = applyPollVote(poll(), 'a', 'me')
    if (!first.ok) throw new Error('first vote refused')
    expect(votes(applyPollVote(first.poll, 'c', 'me'))).toEqual(['a:sam', 'b:', 'c:jo+me'])
  })

  it('takes a vote back when the same option is tapped again', () => {
    expect(votes(applyPollVote(poll(), 'a', 'sam'))).toEqual(['a:', 'b:', 'c:jo'])
  })

  it('on a pick-many poll, touches only the tapped option', () => {
    const multi = poll({ allowMultiple: true })
    const first = applyPollVote(multi, 'a', 'jo')
    expect(votes(first)).toEqual(['a:sam+jo', 'b:', 'c:jo'])
    if (!first.ok) throw new Error('unreachable')
    expect(votes(applyPollVote(first.poll, 'c', 'jo'))).toEqual(['a:sam+jo', 'b:', 'c:'])
  })

  it('refuses a closed poll, and one whose closing time has passed', () => {
    expect(applyPollVote(poll({ closed: true }), 'a', 'me')).toEqual({ ok: false, reason: 'closed' })
    const now = Date.parse('2026-12-23T12:00:00Z')
    expect(applyPollVote(poll({ closeAt: '2026-12-23T11:59:59Z' }), 'a', 'me', now)).toEqual({ ok: false, reason: 'closed' })
    expect(applyPollVote(poll({ closeAt: '2026-12-23T12:00:01Z' }), 'a', 'me', now).ok).toBe(true)
  })

  it('refuses an option that is not there, a missing voter, and a message that is not a poll', () => {
    expect(applyPollVote(poll(), 'zzz', 'me')).toEqual({ ok: false, reason: 'no_such_option' })
    expect(applyPollVote(poll(), 'a', '')).toEqual({ ok: false, reason: 'no_such_option' })
    expect(applyPollVote(null, 'a', 'me')).toEqual({ ok: false, reason: 'not_a_poll' })
    expect(applyPollVote({ question: 'Q' }, 'a', 'me')).toEqual({ ok: false, reason: 'not_a_poll' })
  })

  it('addresses an option with no id by its position, the way the drawer names it', () => {
    const noIds = { options: [{ text: 'x', votes: [] }, { text: 'y', votes: [] }] }
    const out = applyPollVote(noIds, 'opt-1', 'me')
    if (!out.ok) throw new Error('refused')
    expect((out.poll.options as Array<{ votes: string[] }>).map((o) => o.votes)).toEqual([[], ['me']])
  })

  it('does not report a vote it had nowhere to keep', () => {
    expect(applyPollVote({ options: ['x', 'y'] }, 'opt-0', 'me')).toEqual({ ok: false, reason: 'no_such_option' })
  })

  it('never edits the poll it was given, and keeps every other field', () => {
    const before = poll({ anonymous: true, closeAt: null })
    const copy = JSON.parse(JSON.stringify(before))
    const out = applyPollVote(before, 'b', 'me')
    expect(before).toEqual(copy)
    if (!out.ok) throw new Error('refused')
    expect(out.poll.anonymous).toBe(true)
    expect(out.poll.question).toBe('Who wins this trade?')
  })
})
