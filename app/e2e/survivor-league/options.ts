/** Query options for the Survivor league workspace harness. A plain module: the server page and the client both read it. */
export const SURVIVOR_HARNESS_PHASES = ['setup', 'draft', 'in_season', 'playoffs', 'completed'] as const
export type SurvivorHarnessPhase = (typeof SURVIVOR_HARNESS_PHASES)[number]
export const SURVIVOR_HARNESS_STATUSES = ['none', 'immune', 'out', 'finalist', 'winner'] as const
export type SurvivorHarnessStatus = (typeof SURVIVOR_HARNESS_STATUSES)[number]
