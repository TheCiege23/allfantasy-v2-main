import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { chimmyQuestionInEnglish } from '@/lib/chimmy/chimmyNoteText'

/**
 * Where the trade-target verdict sits in `/api/chat/chimmy`, asserted against the route source —
 * the same source-shape approach as `chimmy-tool-loop-route-wiring.test.ts`, for the same reason:
 * the properties that matter are positional (before the model, after the spend) and a refactor
 * breaks them silently.
 */
const ROUTE = fs.readFileSync(path.join(process.cwd(), 'app', 'api', 'chat', 'chimmy', 'route.ts'), 'utf8')
const idx = (needle: string) => {
  const at = ROUTE.indexOf(needle)
  if (at < 0) throw new Error(`route no longer contains: ${needle}`)
  return at
}

const DETERMINISTIC_AT = idx('const deterministic = portfolioReport || (!publicSportsEvent && chimmyDecisionKind(asked))')
const VERDICT_AT = idx('await buildTradeTargetVerdict(')
const UNRESOLVED_RETURN_AT = idx("if (tradeTargetResult?.status === 'unresolved')")
const MAIN_SPEND_PREVIEW_AT = idx("tokenPreview = await spendService.previewSpend(userId, 'ai_chimmy_chat_message', userEmail)")
/* The main charge: the first spend call after the main preview (the live-search one sits far above). */
const MAIN_SPEND_AT = ROUTE.indexOf('await spendService.spendTokensForRule(', MAIN_SPEND_PREVIEW_AT)
/* The unconfirmed-request refusal that follows the main preview. */
const CONFIRMATION_REFUSAL_AT = ROUTE.indexOf("code: 'token_confirmation_required'", MAIN_SPEND_PREVIEW_AT)
const DECIDED_RETURN_AT = idx("if (tradeTargetResult?.status === 'decided')")
const LOOP_AT = idx('if (chimmyToolLoopEnabled)')
const PECR_AT = idx('const pecrResult = await runPECR')

describe('the trade-target verdict in the chat route', () => {
  it('runs after the price shortcut, which now steps aside for it', () => {
    expect(DETERMINISTIC_AT).toBeLessThan(VERDICT_AT)
  })

  it('🛑 reads the MEMBERSHIP-PROVEN league, never the raw request field', () => {
    const call = ROUTE.slice(VERDICT_AT, ROUTE.indexOf('})', VERDICT_AT) + 2)
    expect(call).toMatch(/leagueId:\s*leagueSnapshot\.id/)
    expect(call).not.toMatch(/leagueId:\s*leagueId\b/)
  })

  it('only parses the question for a proven league that allows trades, on a single-decision message', () => {
    expect(ROUTE).toMatch(/const tradeTargetQuestion = leagueSnapshot && !leagueForbidsTrades\(leagueSnapshot\) && !compoundDecision\(asked\)\s*\?\s*parseTradeTargetQuestion\(asked\)\s*:\s*null/)
  })

  /* `asked` is the person's own message, except for one of our suggestions tapped in Spanish. */
  it('reads the question that was asked, not text from anywhere else', () => {
    expect(ROUTE).toMatch(/\blet asked = chimmyQuestionInEnglish\(message\)/)
    expect(ROUTE.match(/^\s*asked = .*$/gm)?.map((line) => line.trim())).toEqual(['asked = portfolioTurn.question'])
    for (const typed of ['Should I trade for Bijan Robinson?', '¿Debería intercambiar por Bijan Robinson?']) {
      expect(chimmyQuestionInEnglish(typed)).toBe(typed)
    }
  })

  /* It reads the whole message; a compound one is split by the shared service, never read whole. */
  it('takes its compound test from the shared clause splitter, not a copy of it', () => {
    expect(ROUTE).toMatch(/import \{ compoundDecision \} from '@\/lib\/chimmy\/decisionClauses'/)
  })

  /*
   * This read runs BEFORE the shared decision service and is charged when it decides, so without
   * the skip a manager in a no-trade format (Survivor-Guillotine, Tournament) bought a trade
   * verdict the service's format gate refuses free.
   */
  it('takes its "no trades" test from the shared format gate, not a copy of it', () => {
    expect(ROUTE).toMatch(/import \{ leagueForbidsTrades \} from '@\/lib\/chimmy\/decisionFormatGate'/)
  })

  it('is computed AFTER the confirmation check — the drawer sends every paid question twice', () => {
    expect(VERDICT_AT).toBeGreaterThan(CONFIRMATION_REFUSAL_AT)
  })

  it('an unresolved read returns FREE, before anything is charged', () => {
    expect(UNRESOLVED_RETURN_AT).toBeGreaterThan(CONFIRMATION_REFUSAL_AT)
    expect(UNRESOLVED_RETURN_AT).toBeLessThan(MAIN_SPEND_AT)
    const block = ROUTE.slice(UNRESOLVED_RETURN_AT, ROUTE.indexOf('  const decisionAnswer =', UNRESOLVED_RETURN_AT))
    expect(block).toMatch(/free:\s*true/)
    expect(block).not.toMatch(/tokenSpend/)
  })

  it('a decided verdict is returned only AFTER the spend settles', () => {
    expect(MAIN_SPEND_AT).toBeGreaterThan(MAIN_SPEND_PREVIEW_AT)
    expect(DECIDED_RETURN_AT).toBeGreaterThan(MAIN_SPEND_AT)
    const block = ROUTE.slice(DECIDED_RETURN_AT, LOOP_AT)
    expect(block).toMatch(/tokenSpend:/)
    expect(block).toMatch(/spendLedger/)
  })

  it('🛑 and BEFORE any model can answer the same question', () => {
    expect(DECIDED_RETURN_AT).toBeLessThan(LOOP_AT)
    expect(DECIDED_RETURN_AT).toBeLessThan(PECR_AT)
    // The verdict's text is the rendered decision — no model output is involved on this path.
    const block = ROUTE.slice(DECIDED_RETURN_AT, LOOP_AT)
    expect(block).toMatch(/renderTradeTargetVerdict\(v\)/)
    expect(block).toMatch(/grok:\s*'skipped'/)
  })

  it('tells the drawer which league the answer was about, on both returns', () => {
    expect(ROUTE.slice(UNRESOLVED_RETURN_AT, MAIN_SPEND_AT)).toMatch(/leagueGrounding: tradeTargetGrounding/)
    expect(ROUTE.slice(DECIDED_RETURN_AT, LOOP_AT)).toMatch(/leagueGrounding: tradeTargetGrounding/)
  })

  /*
   * 2026-09-29: the decided verdict wrote NO history — a paid "should I trade for X" answer vanished
   * from the thread on reload. It now writes both halves before returning, after the spend, with the
   * YES/NO chip lifted from the same meta.decision the response sends, and a failed write cannot
   * break the answer.
   */
  it('writes the decided verdict to chat history, with its chip, after the spend and before the return', () => {
    const decidedReturn = ROUTE.indexOf('return NextResponse.json({', DECIDED_RETURN_AT)
    const block = ROUTE.slice(DECIDED_RETURN_AT, decidedReturn)
    expect(block).toMatch(/await Promise\.allSettled\(\[/)
    expect(block).toMatch(/appendChatHistory\(\{ conversationId, role: 'user'/)
    expect(block).toMatch(/appendChatHistory\(\{ conversationId, role: 'assistant', content: text/)
    expect(block).toMatch(/\.\.\.decisionDisplayPolish\(targetDecision\)/)
    // The response and the stored row carry ONE decision object.
    expect(ROUTE.slice(decidedReturn, LOOP_AT)).toMatch(/decision: targetDecision,/)
    expect(DECIDED_RETURN_AT).toBeGreaterThan(MAIN_SPEND_AT)
  })
})
