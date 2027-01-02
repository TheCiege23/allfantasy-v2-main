import test from 'node:test'
import assert from 'node:assert/strict'
import { detectPublicSportsEvent } from '../lib/ai/publicSportsEvents.ts'
import {
  paritySummary,
  isCareerAsk,
  helpTopic,
  isSlateCount,
  sportsIn,
  SPORTS,
} from '../lib/chimmy/intelligence.ts'

const queries = [
  'When is the NBA lottery?',
  'When is the NHL draft?',
  'When is the MLB draft?',
  "What's the NFL draft order for the Bears?",
  'What picks do the Lakers own in the NBA draft?',
  'What are the latest trades in the NBA?',
  'Give me the trades that happened today.',
  'What NFL players were released today?',
  'Who was picked up in MLB today?',
  'Which NHL players signed today?',
  'Who was drafted first in the NBA draft?',
  'What are the latest Lakers trades?',
  'Should I trade my RB?',
]
for (const [i, q] of queries.entries())
  test(q, () => {
    assert.equal(
      detectPublicSportsEvent(q, () => /Bears|Lakers/.test(q)),
      i === 12 ? null : i < 5 || i === 10 ? 'draft' : 'transaction',
    )
  })
for (const sport of SPORTS)
  test(sport + ' schedule and transaction scope', () => {
    const q = 'How many ' + sport + ' games are tonight?'
    assert.equal(isSlateCount(q), true)
    assert.deepEqual(sportsIn(q), [sport])
    assert.equal(
      detectPublicSportsEvent('Latest ' + sport + ' trades today', () => false),
      'transaction',
    )
    assert.equal(
      detectPublicSportsEvent('Which ' + sport + ' players were released today?', () => false),
      'transaction',
    )
  })
test('private information never goes to public event search', () => {
  for (const q of [
    'Who did my NBA team trade today?',
    'League trades today',
    'My NFL draft order',
    'What were our latest NBA trades?',
    'Which waiver claims were released today?',
    'What are the latest pending trades in my league?',
  ]) {
    assert.equal(
      detectPublicSportsEvent(q, () => true),
      null,
      q,
    )
  }
  assert.equal(isSlateCount('How many games are my players in tonight?'), false)
  assert.equal(isCareerAsk('What is my lifetime record on Yahoo?'), true)
  assert.equal(isCareerAsk('What is my record against Mike?'), false)
})
test('support topics', () => {
  for (const [q, topic] of Object.entries({
    'How do I connect my Sleeper account?': 'connected',
    'How do I change my password?': 'security',
    'How do I cancel my subscription?': 'billing',
    'How many tokens do I have?': 'tokens',
    'Where are settings?': 'settings',
    'How do I mute alerts?': 'notifications',
  }))
    assert.equal(helpTopic(q), topic)
  assert.equal(helpTopic('Should I trade my player?'), null)
})
test('parity handles ties and missing observations', () => {
  const team = { wins: 1, losses: 0, ties: 1, pointsFor: 200, pointsAgainst: 150 }
  assert.match(paritySummary([team, { ...team, wins: 0, losses: 1 }]), /50.0 percentage points/)
  assert.match(paritySummary([team, { ...team, wins: 0, ties: 0 }]), /needs/)
})
