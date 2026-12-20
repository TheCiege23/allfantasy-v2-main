/**
 * Frontend types for Salary Cap summary and UI state. PROMPT 340.
 */

interface SalaryCapSummaryConfig {
  mode: string
  startupCap: number
  retentionAllowance?: number
  retentionDeadline?: string | null
  capGrowthPercent: number
  contractMinYears: number
  contractMaxYears: number
  tagWindowOpen?: boolean
  rookieOptionEnabled?: boolean
  rookieContractYears: number
  minimumSalary: number
  deadMoneyEnabled: boolean
  deadMoneyPercentPerYear: number
  rolloverEnabled: boolean
  rolloverMax: number
  capFloorEnabled?: boolean
  capFloorAmount?: number | null
  extensionsEnabled: boolean
  franchiseTagEnabled: boolean
  startupDraftType: string
  futureDraftType: string
  auctionHoldback: number
  weightedLotteryEnabled: boolean
  offseasonPhase: string | null
  /** ISO time the franchise tag window closes, when the commissioner set one (lib/salary-cap/tagWindow.ts). */
  offseasonPhaseEndsAt?: string | null
  /** Optional contract rules (lib/salary-cap/contractTerms.ts). Absent on older responses: the league default. */
  bidDiscountPercentPerYear?: number
  practiceSquadCapPercent?: number
  deadMoneyCurrentPercent?: number
  practiceSquadDeadPercent?: number
  holdbackUntilDraftsFinish?: boolean
  /** ISO time extensions close, when the commissioner set a deadline. */
  extensionWindowEndsAt?: string | null
  /** Restricted free agency (lib/salary-cap/TenderService.ts). */
  restrictedFreeAgencyEnabled?: boolean
  tenderRaisePercent?: number
  tenderCompensationRound?: number
  tenderMatchDays?: number
  tenderWindowOpen?: boolean
}

interface SalaryCapSummaryLedger {
  rosterId: string
  capYear: number
  totalCapHit: number
  deadMoneyHit: number
  rolloverUsed: number
  capSpace: number
}

interface FutureCapYearUI {
  capYear: number
  capCeiling: number
  totalCapHit: number
  deadMoney: number
  projectedSpace: number
  contractCount: number
}

interface ContractRowUI {
  id: string
  playerId: string
  playerName: string | null
  position: string | null
  salary: number
  yearsTotal: number
  contractYear: number
  yearsRemaining: number
  canPreviewTag?: boolean
  extension?: { extensionPrice: number; maxExtensionYears: number }
  /** Next season's price, when this rookie's option can be picked up. */
  rookieOptionSalary?: number
  /** Next season's salary if this ending contract is tendered now. */
  tenderSalary?: number
  practiceSquad?: boolean
  status: string
  source: string
}

export interface SalaryCapSummary {
  config: SalaryCapSummaryConfig
  myRosterId?: string
  leagueTeams?: Array<{ rosterId: string; teamName: string; contracts: ContractRowUI[] }>
  canManageContracts?: boolean
  bidProjection?: FutureCapYearUI[]
  /** An imported league with no contracts on file: why the cap screens are empty (lib/salary-cap/importedContractsNote.ts). */
  contractsNote?: string | null
  /** The viewer is the commissioner of an imported cap league and may upload its contract sheet. */
  canImportContracts?: boolean
  /** The viewer may change the cap rules (commissioner with league-settings access). */
  canEditRules?: boolean
  rookieReserve?: { year: number; amount: number; available: number; auction: boolean } | 'unavailable' | null
  ledger: SalaryCapSummaryLedger | null
  futureProjection: FutureCapYearUI[]
  contracts: ContractRowUI[]
  expiringCount: number
  extensionCandidatesCount: number
  tagCandidatesCount: number
  optionCandidatesCount?: number
  /** Commissioner charges (positive) and credits (negative), league-wide. */
  adjustments?: Array<{ id: string; rosterId: string; teamName: string; capYear: number; amount: number; reason: string }>
  /** This offseason's restricted free agents, league-wide. `fromName` placed the tender; `ownerName` holds the player now. */
  tenders?: Array<{
    id: string; playerId: string; playerName: string | null; position: string | null; status: string; capYear: number
    ownerRosterId: string; ownerName: string; fromName: string; tenderSalary: number; compensationRound: number
    offerRosterId: string | null; offerName: string | null; offerSalary: number | null; offerYears: number | null
    pick: string | null; matchDeadline: string | null
  }>
  deadMoneyTotal: number
  rookieContractCount: number
  events: { eventType: string; metadata?: unknown; createdAt: string }[]
  lottery: { seed: string | null; order: unknown } | null
  /** League identity for the specialty hero; absent on older responses. */
  league?: { name: string | null; sport: string; season: number; teamCount: number | null; capYear: number } | null
  /** Cut contracts still charging dead money this cap year. */
  deadContracts?: { id: string; playerName: string | null; position: string | null; deadThisYear: number }[]
}

export type SalaryCapView = 'home' | 'cap-dashboard' | 'contracts' | 'team-builder' | 'draft' | 'ai' | 'rules'
