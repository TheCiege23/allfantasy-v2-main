import { z } from 'zod'

const slot = z.number().int().min(1).max(64)
const text = z.string().min(1).max(180)
export const weeklyMockBoardSchema = z.object({
  savedAt: z.string().datetime(),
  version: z.string(),
  season: z.number().int(),
  mode: z.enum(['redraft', 'keeper', 'dynasty']),
  pool: z.enum(['vet', 'rookie', 'combined']),
  order: z.enum(['official', 'projected']),
  draftType: z.enum(['snake', 'linear']),
  rankingSource: z.enum(['practice_pool', 'stored_pool']),
  rounds: z.number().int().min(1).max(35),
  changeCount: z.number().int().min(0).nullable(),
  draftSessionId: z.string().optional(),
  seats: z.array(z.object({ slot, label: text })).max(64),
  picks: z.array(z.object({
    overall: z.number().int().min(1).max(600),
    round: z.number().int().min(1).max(35),
    slot, ownerSlot: slot,
    playerId: z.string().min(1).max(200),
    name: text,
    position: z.string().min(1).max(32),
    team: z.string().max(40),
    keeper: z.boolean(),
  })).max(600),
})
export type WeeklyMockBoard = z.infer<typeof weeklyMockBoardSchema>
export type WeeklyMockBoardState = {
  status: 'waiting' | 'ready' | 'rankings_unavailable' | 'unsupported'
  boards: WeeklyMockBoard[]
  resultsBySavedDate?: Record<string, { matches: number; compared: number; actualPlayerPicks: number }>
}
