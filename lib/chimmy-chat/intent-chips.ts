import type { ChimmySuggestedChip } from '@/lib/chimmy-interface/types'
import type { ChimmyAIAnalyticsIngressEvent } from '@/lib/chimmy-chat/analytics-events'

type ChimmyIntentChipTopic = NonNullable<ChimmyAIAnalyticsIngressEvent['topic']>

type ChimmyIntentChipDefinition = {
  id: string
  label: string
  topic: ChimmyIntentChipTopic
  buildPrompt: (context: { leagueName?: string | null }) => string
  /** The same question for somebody who reads AllFantasy in Spanish: what is sent, so Chimmy answers in it. */
  buildPromptEs: (context: { leagueName?: string | null }) => string
}

const INTENT_CHIP_DEFINITIONS: ChimmyIntentChipDefinition[] = [
  {
    id: 'chip-trade-help',
    label: 'Trade Help',
    topic: 'trade',
    buildPrompt: ({ leagueName }) =>
      leagueName
        ? `Help me evaluate a trade in ${leagueName}. Give fair value, risk, and a recommended next move.`
        : 'Help me evaluate a trade. Give fair value, risk, and a recommended next move.',
    buildPromptEs: ({ leagueName }) =>
      `Ayúdame a evaluar un intercambio${leagueName ? ` en ${leagueName}` : ''}. Dime si el valor es justo, qué riesgo tiene y qué harías ahora.`,
  },
  {
    id: 'chip-start-sit',
    label: 'Start/Sit',
    topic: 'start_sit',
    buildPrompt: ({ leagueName }) =>
      leagueName
        ? `Give me start/sit guidance for ${leagueName} with confidence tiers and key risks.`
        : 'Give me start/sit guidance with confidence tiers and key risks.',
    buildPromptEs: ({ leagueName }) =>
      `Dime a quién alinear y a quién dejar en la banca${leagueName ? ` en ${leagueName}` : ''}, con cuánta seguridad y los riesgos principales.`,
  },
  {
    id: 'chip-waiver-help',
    label: 'Waiver Help',
    topic: 'waiver',
    buildPrompt: ({ leagueName }) =>
      leagueName
        ? `What are the best waiver adds in ${leagueName} this week, and how should I prioritize them?`
        : 'What are the best waiver adds this week, and how should I prioritize them?',
    buildPromptEs: ({ leagueName }) =>
      `¿Cuáles son los mejores agentes libres de esta semana${leagueName ? ` en ${leagueName}` : ''} y en qué orden los reclamo?`,
  },
  {
    id: 'chip-todays-injuries',
    label: "Today's Injuries",
    topic: 'injury',
    buildPrompt: ({ leagueName }) =>
      leagueName
        ? `Summarize today's injury impacts for ${leagueName} and how they affect lineup decisions.`
        : "Summarize today's injury impacts and how they affect lineup decisions.",
    buildPromptEs: ({ leagueName }) =>
      `Resume las lesiones de hoy${leagueName ? ` que afectan a ${leagueName}` : ''} y cómo cambian mi alineación.`,
  },
  {
    id: 'chip-league-recap',
    label: 'League Recap',
    topic: 'general',
    buildPrompt: ({ leagueName }) =>
      leagueName
        ? `Give me a quick league recap for ${leagueName}: biggest trends, risers, and urgent moves.`
        : 'Give me a quick league recap: biggest trends, risers, and urgent moves.',
    buildPromptEs: ({ leagueName }) =>
      `Hazme un resumen rápido de ${leagueName ? leagueName : 'mi liga'}: qué ha cambiado, quién sube y qué es urgente.`,
  },
  {
    id: 'chip-draft-help',
    label: 'Draft Help',
    topic: 'draft',
    buildPrompt: ({ leagueName }) =>
      leagueName
        ? `Give me a draft strategy plan for ${leagueName}: best value targets, fades, and next-pick priorities.`
        : 'Give me a draft strategy plan: best value targets, fades, and next-pick priorities.',
    buildPromptEs: ({ leagueName }) =>
      `Dame un plan para el draft${leagueName ? ` de ${leagueName}` : ''}: los mejores valores, a quién evitar y qué priorizar en mi próxima selección.`,
  },
  {
    id: 'chip-commissioner-help',
    label: 'Commissioner Help',
    topic: 'commissioner',
    buildPrompt: ({ leagueName }) =>
      leagueName
        ? `What commissioner actions should I take in ${leagueName} right now, and why?`
        : 'What commissioner actions should I take right now, and why?',
    buildPromptEs: ({ leagueName }) =>
      `¿Qué debería hacer ahora como comisionado${leagueName ? ` de ${leagueName}` : ''} y por qué?`,
  },
]

export function getChimmyIntentChipDefinitions(): ChimmyIntentChipDefinition[] {
  return INTENT_CHIP_DEFINITIONS
}

/** The labels stay English here: they are also what is counted. `chimmyLabelText` words them on screen. */
export function getChimmyIntentChips(args: {
  leagueName?: string | null
  source?: string | null
  language?: string | null
}): ChimmySuggestedChip[] {
  const es = args.language === 'es'
  const regular = INTENT_CHIP_DEFINITIONS.map((chip) => ({
    id: chip.id,
    label: chip.label,
    category: chip.topic,
    prompt: (es ? chip.buildPromptEs : chip.buildPrompt)({ leagueName: args.leagueName }),
  }))
  const bracket: ChimmySuggestedChip = {
    id: 'chip-my-brackets', label: 'My brackets', category: 'general',
    prompt: es
      ? '¿Cómo van mis brackets? Muéstrame mis entradas, los pronósticos ya decididos y mis puntos o puestos en cada grupo.'
      : 'How are my brackets doing? Show my entries, decided picks, and any stored pool scores or ranks.',
  }
  return !args.leagueName || args.source?.includes('bracket')
    ? [bracket, ...regular]
    : [...regular.slice(0, 3), bracket, ...regular.slice(3)]
}
