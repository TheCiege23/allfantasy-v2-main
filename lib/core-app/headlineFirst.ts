/**
 * The home's headline goes out before the other cards start reading.
 *
 * WHY. The home starts about 30 card reads at once, on one server thread. On an ordinary repeat visit the headline
 * ("5 lineups to fix") already has its answer, but the server was busy with everyone else's rows, so the finished
 * headline sat in line behind them. Nothing about the headline was slow.
 *
 * HOW. Every read except the headline's own starts through `after`, which waits until the headline has been drawn
 * (`drawn`, called by the headline card in components/core-app/home/HomeCards.tsx) and written out. The same idea
 * already holds the league rail back until the cards have landed (lib/core-app/railAfterCards.ts).
 *
 * ⚠ DRAWN, NOT READ. Opening as soon as the headline's DATA is ready does nothing on a repeat visit: that data is in
 * memory, so the reads would start before the page had drawn a single card, exactly as before.
 *
 * ⚠ ONLY A HEADLINE WITH SOMETHING TO SAY IS WORTH WAITING FOR. With no saved lineups to show, the headline waits for
 * Sleeper, for seconds, and holding the cards for that would only make the page later. So the reads start as soon as we
 * know there is nothing to draw yet.
 *
 * ⚠ THE GATE ALWAYS OPENS. A visitor who left never has their headline drawn; after `HEADLINE_FIRST_MAX_WAIT_MS` the
 * reads start anyway.
 */
import { createRailGate } from './railAfterCards'

/** The longest the other cards wait for a headline that has its answer. A limit for a page that broke, not a target. */
export const HEADLINE_FIRST_MAX_WAIT_MS = 4_000

/**
 * Turns of the event loop between the headline being drawn and the reads starting. React hands the drawn card to the
 * HTML renderer, which writes it out over the next few turns; a read started before that gets in front of it again.
 */
const FLUSH_TURNS = 10

export type HeadlineGate = {
  /** Start `load` once the headline has gone out, or once there is no reason to wait for it. */
  after: <T>(load: () => Promise<T>) => Promise<T>
  /** The headline is drawn. Safe to call more than once. */
  drawn: () => void
  /**
   * The headline's two sources (`openHomePortfolio`): the checked lineups, and the saved ones shown while those are
   * checked, null when there are none. Opens the gate at once when neither has anything to draw yet.
   */
  waitsFor: (checked: Promise<unknown>, saved: Promise<unknown>) => void
}

async function turns(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn += 1) await new Promise<void>((resolve) => setImmediate(resolve))
}

export function createHeadlineGate(maxWaitMs: number = HEADLINE_FIRST_MAX_WAIT_MS): HeadlineGate {
  const gate = createRailGate(maxWaitMs)
  return {
    after: (load) => gate.opened.then(load),
    drawn: () => gate.releaseAfter(turns(FLUSH_TURNS)),
    waitsFor: (checked, saved) => {
      let answered = false
      const settle = () => {
        answered = true
      }
      checked.then(settle, settle)
      void (async () => {
        const kept = await saved.catch(() => null)
        // "Nothing saved" is also the answer when the checked lineups were ready first; let that one land.
        await turns(2)
        if (!kept && !answered) gate.releaseAfter(Promise.resolve())
      })()
    },
  }
}

/** A gate that is open from the start: every other screen, and a home with no saved lineups to show first. */
export function openHeadlineGate(): HeadlineGate {
  return { after: (load) => load(), drawn: () => undefined, waitsFor: () => undefined }
}
