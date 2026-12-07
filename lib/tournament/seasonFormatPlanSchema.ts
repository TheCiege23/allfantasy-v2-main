import { z } from 'zod'
import { mlbTournamentPlanningWeeks, TOURNAMENT_SPORT_FORMATS } from './seasonFormatPreview'

export const seasonFormatPlanSchema = z.object({
  name: z.string().trim().min(3).max(120),
  sport: z.enum(['MLB', 'NBA', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER']),
  openingLeagues: z.number().int().min(1),
  draftType: z.enum(['snake', 'auction', 'offline', 'auto']),
  mlbDates: z.object({ opensOn: z.string().date(), endsOn: z.string().date() }).strict().optional(),
}).strict().superRefine((plan, context) => {
  if (plan.mlbDates && (plan.sport !== 'MLB' || mlbTournamentPlanningWeeks(plan.mlbDates) < 5)) {
    context.addIssue({ code: 'custom', path: ['mlbDates'], message: 'An MLB calendar needs five full weeks for three scoring stages and two drafts.' })
  }
  if (plan.openingLeagues > TOURNAMENT_SPORT_FORMATS[plan.sport].maxOpeningLeagues) {
    context.addIssue({ code: 'custom', path: ['openingLeagues'], message: 'Choose a field size within the limit for this sport.' })
  }
})
