/**
 * From college to the NBA, all the way to a manager's pro roster. Runs on every import-players tick, all year: the
 * draft is in late June, undrafted players sign from then on, and the college roster pass this used to ride on sleeps
 * from May to September.
 *
 * First mark the college prospects the NBA drafted, then the undrafted ones now on an NBA roster
 * (lib/devy/ncaabDraftGraduation.ts), then take each one's rights the rest of the way in the leagues that hold him
 * (./graduationSweep, which football shares).
 */
import { prisma } from '@/lib/prisma'
import { graduateHeldRights, type GraduationSweepResult } from './graduationSweep'
import {
  markNcaabDraftedProspects, markNcaabUndraftedSignings, type NcaabDraftGraduationResult, type NcaabUndraftedSigningResult,
} from './ncaabDraftGraduation'

export type NbaGraduationSweepResult = GraduationSweepResult & { marked: NcaabDraftGraduationResult; signed: NcaabUndraftedSigningResult }

export async function sweepNbaGraduations(input: { now: Date; deadlineAt: number }): Promise<NbaGraduationSweepResult> {
  const marked = await markNcaabDraftedProspects(prisma, input)
  // After the draft, so a drafted player on his new team's roster is never taken for an undrafted one.
  const signed = await markNcaabUndraftedSignings(prisma, input)
  const rights = await graduateHeldRights('NBA', input)
  return { ...rights, marked, signed, complete: marked.complete && signed.complete && rights.complete }
}
