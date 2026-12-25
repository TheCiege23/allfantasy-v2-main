/**
 * The NBA draft, all the way to a manager's pro roster. Runs on every import-players tick, all year: the draft is in
 * late June, and the college roster pass this used to ride on sleeps from May to September.
 *
 * First mark the college prospects the NBA drafted (lib/devy/ncaabDraftGraduation.ts), then take each one's rights the
 * rest of the way in the leagues that hold him (./graduationSweep, which football shares).
 */
import { prisma } from '@/lib/prisma'
import { graduateHeldRights, type GraduationSweepResult } from './graduationSweep'
import { markNcaabDraftedProspects, type NcaabDraftGraduationResult } from './ncaabDraftGraduation'

export type NbaGraduationSweepResult = GraduationSweepResult & { marked: NcaabDraftGraduationResult }

export async function sweepNbaGraduations(input: { now: Date; deadlineAt: number }): Promise<NbaGraduationSweepResult> {
  const marked = await markNcaabDraftedProspects(prisma, input)
  const rights = await graduateHeldRights('NBA', input)
  return { ...rights, marked, complete: marked.complete && rights.complete }
}
