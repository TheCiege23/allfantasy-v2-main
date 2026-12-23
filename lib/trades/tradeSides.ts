/**
 * The teams of any trade row the panel sends, in one shape for the sentence and the letters. A row lists its teams in
 * `participantSides`; an older or platform row carries only what moved each way, so its teams are named here.
 * Pure and client-safe.
 */
import type { DealGrades } from './teamGrades'
import { sentenceFromSides, type CardAsset, type CardSide, type SentenceMove, type SentenceTeam } from './tradeSentence'

type Asset = CardAsset & { id: string }

export type TradeRow = {
  direction: 'incoming' | 'outgoing' | 'complete'
  partnerName: string
  proposerName?: string | null
  receiverName?: string | null
  proposerRosterId?: string | null
  viewerRosterId?: string | null
  viewerIsProposer?: boolean
  /** The reader is one of the teams. A finished platform trade says only this: it records no proposer. */
  viewerIsParticipant?: boolean
  participantSides?: ReadonlyArray<Omit<CardSide, 'assets' | 'received'> & { assets: ReadonlyArray<Asset>; received?: ReadonlyArray<Asset> }> | null
  /** What left the viewer's team, or the proposer's when the viewer is not in the deal. */
  sent: ReadonlyArray<Asset>
  received: ReadonlyArray<Asset>
}

/** What a platform row says instead of a team name when the viewer sent the offer. */
const UNNAMED = 'Awaiting response'

export function tradeSides(t: TradeRow, words: { you: string; otherTeam: string }): { sides: CardSide[]; proposerId: string | null } {
  if (t.participantSides?.length) {
    return { sides: [...t.participantSides], proposerId: t.proposerRosterId ?? (t.viewerIsProposer ? t.viewerRosterId ?? null : null) }
  }
  const partner = t.partnerName && t.partnerName !== UNNAMED ? t.partnerName : words.otherTeam
  const watching = t.direction === 'complete' && !t.viewerIsParticipant
  return {
    sides: [
      watching
        ? { rosterId: 'you', name: t.proposerName || words.otherTeam, assets: t.sent, received: t.received }
        : { rosterId: 'you', name: words.you, isViewer: true, assets: t.sent, received: t.received },
      { rosterId: 'them', name: watching ? t.receiverName || partner : partner, assets: t.received, received: t.sent },
    ],
    proposerId: t.direction === 'incoming' ? 'them' : 'you',
  }
}

/** Everything `TradeSentence` takes, for one row. */
export function sentenceOfTrade(t: TradeRow, words: { you: string; otherTeam: string }): { teams: SentenceTeam[]; moves: SentenceMove[]; proposerId: string | null } {
  const { sides, proposerId } = tradeSides(t, words)
  return { ...sentenceFromSides(sides), proposerId }
}

/** One team's own grade out of the row's letters, or null when the row carries none for it. */
export function gradeOfTeam(grades: DealGrades | null | undefined, rosterId: string | null | undefined) {
  return (rosterId && grades?.teams.find((t) => t.rosterId === rosterId)?.grade) || null
}
