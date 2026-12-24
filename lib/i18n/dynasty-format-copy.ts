/**
 * English + Spanish copy for the NBA/NHL/MLB dynasty format presets and the commissioner
 * "Taxi squad" section.
 *
 * Kept beside `lib/i18n/translations` rather than in it: the dictionary is large and edited by many
 * concurrent changes, and these strings belong to two components only. Both read `useLanguage()`
 * and pick a column here; anything that is not Spanish reads English.
 */
import { formatFaab } from '@/lib/waiver-wire/faabBudgetLimit'

type DynastyFormatLang = 'en' | 'es'

export function dynastyFormatLang(language: string | null | undefined): DynastyFormatLang {
  return String(language ?? '').toLowerCase().startsWith('es') ? 'es' : 'en'
}

type Copy = { label: string; hint: string }

export const DYNASTY_SPORT_PRESET_COPY: Record<string, Record<DynastyFormatLang, Copy>> = {
  nba_dynasty_points_taxi: {
    en: { label: 'Points dynasty + taxi (standard)', hint: '10 starters · 8 bench · 3 IL · 4 taxi (rookies + 2nd year).' },
    es: { label: 'Dinastía por puntos + taxi (estándar)', hint: '10 titulares · 8 banca · 3 IL · 4 taxi (novatos + 2.º año).' },
  },
  nba_dynasty_points_compact: {
    en: { label: 'Compact points dynasty', hint: '10 starters · 5 bench · 3 IL · 3 taxi (rookies only).' },
    es: { label: 'Dinastía por puntos compacta', hint: '10 titulares · 5 banca · 3 IL · 3 taxi (solo novatos).' },
  },
  nba_dynasty_points_deep: {
    en: { label: 'Deep points dynasty', hint: '10 starters · 12 bench · 4 IL · 6 taxi (up to 3rd year).' },
    es: { label: 'Dinastía por puntos profunda', hint: '10 titulares · 12 banca · 4 IL · 6 taxi (hasta 3.er año).' },
  },
  nhl_dynasty_points_taxi: {
    en: { label: 'Skater/goalie points dynasty', hint: '14 starters (2 G) · 13 bench · 3 IR · 4 taxi (rookies + 2nd year).' },
    es: { label: 'Dinastía por puntos (patinadores/porteros)', hint: '14 titulares (2 G) · 13 banca · 3 IR · 4 taxi (novatos + 2.º año).' },
  },
  nhl_dynasty_points_minors: {
    en: { label: 'Deep-bench points dynasty', hint: '14 starters (2 G) · 18 bench · 3 IR · 4 taxi (up to 3rd year).' },
    es: { label: 'Dinastía por puntos con banca profunda', hint: '14 titulares (2 G) · 18 banca · 3 IR · 4 taxi (hasta 3.er año).' },
  },
  mlb_dynasty_points_minors: {
    en: { label: 'Points dynasty (standard)', hint: '23 starters · 18 bench · 4 IL · 4 taxi (rookies + 2nd year).' },
    es: { label: 'Dinastía por puntos (estándar)', hint: '23 titulares · 18 banca · 4 IL · 4 taxi (novatos + 2.º año).' },
  },
  mlb_dynasty_points_deep: {
    en: { label: 'Deep-bench points dynasty', hint: '23 starters · 26 bench · 6 IL · 4 taxi (up to 3rd year).' },
    es: { label: 'Dinastía por puntos con banca profunda', hint: '23 titulares · 26 banca · 6 IL · 4 taxi (hasta 3.er año).' },
  },
}

export function dynastySportPresetCopy(id: string, lang: DynastyFormatLang): Copy {
  return DYNASTY_SPORT_PRESET_COPY[id]?.[lang] ?? { label: id, hint: '' }
}

export const DYNASTY_FORMAT_UI_COPY = {
  en: {
    formatLabel: 'Dynasty format',
    custom: 'Custom',
    formatHelp: 'Sets bench, injured-reserve and taxi depth plus points scoring. Starters follow the sport’s dynasty lineup.',
    editTitle: 'Dynasty format preset',
    editHelp: 'Before the draft you can switch to another preset. It rewrites bench, injured-reserve and taxi slots and taxi eligibility. Scoring is edited on the Scoring tab.',
    apply: 'Apply preset',
    applying: 'Applying…',
    applied: 'Preset applied',
    locked: 'Presets can only be applied before the draft.',
    failed: 'Could not apply the preset',
  },
  es: {
    formatLabel: 'Formato de dinastía',
    custom: 'Personalizado',
    formatHelp: 'Define la profundidad de banca, reserva de lesionados y taxi, con puntuación por puntos. Los titulares siguen la alineación de dinastía del deporte.',
    editTitle: 'Preajuste de formato de dinastía',
    editHelp: 'Antes del draft puedes cambiar a otro preajuste. Reescribe las plazas de banca, reserva de lesionados y taxi, y la elegibilidad del taxi. La puntuación se edita en la pestaña Puntuación.',
    apply: 'Aplicar preajuste',
    applying: 'Aplicando…',
    applied: 'Preajuste aplicado',
    locked: 'Los preajustes solo se pueden aplicar antes del draft.',
    failed: 'No se pudo aplicar el preajuste',
  },
} as const

/** The create wizard's split-startup switch (lib/draft-defaults/startupRookieDraft.ts). */
export const SPLIT_STARTUP_COPY = {
  en: {
    toggle: 'Split the startup into two drafts',
    combined: 'One startup draft: rookies and veterans drafted together.',
    split: (rookieRounds: number) =>
      `Two drafts: a veterans draft first, then a ${rookieRounds}-round rookie draft in the reverse order. The season starts after both.`,
  },
  es: {
    toggle: 'Dividir el draft inicial en dos drafts',
    combined: 'Un solo draft inicial: novatos y veteranos juntos.',
    split: (rookieRounds: number) =>
      `Dos drafts: primero un draft de veteranos, luego un draft de novatos de ${rookieRounds} rondas en el orden inverso. La temporada empieza después de ambos.`,
  },
} as const

/** The create wizard's "taxi spots count as startup rounds" switch (lib/taxi/startupTaxiRounds.ts). */
export const STARTUP_TAXI_ROUNDS_COPY = {
  en: {
    toggle: 'Taxi spots count as startup draft rounds',
    off: 'Off: the startup drafts starters and bench; taxi spots fill later.',
    on: (taxi: number) =>
      `On: ${taxi} more ${taxi === 1 ? 'round' : 'rounds'} at the end of the startup. Only taxi-eligible players (rookies) can be picked there, and each one goes straight to the taxi squad.`,
  },
  es: {
    toggle: 'Los lugares de taxi cuentan como rondas del draft inicial',
    off: 'Desactivado: el draft inicial cubre titulares y banquillo; los lugares de taxi se llenan después.',
    on: (taxi: number) =>
      `Activado: ${taxi} ${taxi === 1 ? 'ronda más' : 'rondas más'} al final del draft inicial. Ahí solo se pueden elegir jugadores aptos para taxi (novatos), y cada uno va directamente a la escuadra taxi.`,
  },
} as const

/** The dynasty roster and waivers the create wizard's Review step summarises. */
export type ReviewRoster = { starters: number; bench: number; ir: number; taxi: number }

export const DYNASTY_REVIEW_COPY = {
  en: {
    roster: 'Roster',
    waivers: 'Waivers',
    rosterValue: (r: ReviewRoster) => `${r.starters} starters · ${r.bench} bench · ${r.ir} IR · ${r.taxi} taxi`,
    faab: (budget: number) => `FAAB · ${formatFaab(budget)} budget · none before the draft`,
    priority: 'Waiver priority · none before the draft',
  },
  es: {
    roster: 'Plantilla',
    waivers: 'Reclamos',
    rosterValue: (r: ReviewRoster) => `${r.starters} titulares · ${r.bench} banca · ${r.ir} IR · ${r.taxi} taxi`,
    faab: (budget: number) => `FAAB · presupuesto ${formatFaab(budget)} · ningún reclamo antes del draft`,
    priority: 'Prioridad de reclamo · ningún reclamo antes del draft',
  },
} as const

export const TAXI_SECTION_COPY = {
  en: {
    title: 'Taxi squad',
    subtitle: 'Every taxi option for this league in one place.',
    slots: 'Taxi squad slots',
    allowNonRookies: 'Allow non-rookies on taxi',
    yearsLimit: 'Taxi years experience limit',
    noMax: 'No max',
    years: (n: number) => (n === 1 ? '1 year' : `${n} years`),
    week: (n: number) => `Week ${n}`,
    rulesTitle: 'Lock & promotion rules',
    lockBehavior: 'Lock rule',
    inSeasonMoves: 'Allow taxi moves in season',
    postseasonMoves: 'Allow taxi moves in the postseason',
    promotionDeadline: 'Promotion deadline (week)',
    none: 'None',
    saveFailed: 'Could not save the taxi rule',
    unavailableForSport: 'Taxi squads aren’t available for NHL/MLB leagues.',
  },
  es: {
    title: 'Escuadrón taxi',
    subtitle: 'Todas las opciones de taxi de esta liga en un solo lugar.',
    slots: 'Plazas del escuadrón taxi',
    allowNonRookies: 'Permitir no novatos en el taxi',
    yearsLimit: 'Límite de años de experiencia del taxi',
    noMax: 'Sin máximo',
    years: (n: number) => (n === 1 ? '1 año' : `${n} años`),
    week: (n: number) => `Semana ${n}`,
    rulesTitle: 'Reglas de bloqueo y ascenso',
    lockBehavior: 'Regla de bloqueo',
    inSeasonMoves: 'Permitir movimientos de taxi en temporada',
    postseasonMoves: 'Permitir movimientos de taxi en postemporada',
    promotionDeadline: 'Fecha límite de ascenso (semana)',
    none: 'Ninguna',
    saveFailed: 'No se pudo guardar la regla del taxi',
    unavailableForSport: 'Los escuadrones taxi no están disponibles para ligas de NHL/MLB.',
  },
} as const

/** Labels for `TAXI_LOCK_BEHAVIOR_OPTIONS` values (lib/taxi/constants.ts). */
export const TAXI_LOCK_BEHAVIOR_COPY: Record<string, Record<DynastyFormatLang, string>> = {
  once_promoted_no_return: { en: 'Once promoted cannot return', es: 'Una vez ascendido no puede volver' },
  free_move: { en: 'Can move freely', es: 'Puede moverse libremente' },
  commissioner_custom: { en: 'Commissioner custom', es: 'Personalizado por el comisionado' },
}

/** The waivers tab's dynasty offseason rule (lib/waiver-wire/hub-waiver-options.ts, DYNASTY_OFFSEASON_WAIVER_RULES). */
export const DYNASTY_OFFSEASON_WAIVER_COPY = {
  en: {
    label: 'Offseason waivers (year 2 and later)',
    rules: {
      after_rookie_draft: 'Open after the rookie draft',
      open: 'Stay open all offseason',
      on_date: 'Open on a date',
    },
    hint: {
      after_rookie_draft: 'No claims or adds from the end of the season until the rookie draft is done, so nobody takes the rookie class off waivers first.',
      open: 'Claims and adds all offseason, including while the rookie draft is pending.',
      on_date: 'Closed after the season ends, then open on this day in the league’s time zone.',
    },
    always: 'Before a new league’s first draft there are no claims or adds. While open, waivers run exactly as in season.',
    month: 'Month',
    day: 'Day',
  },
  es: {
    label: 'Reclamos en la pretemporada (año 2 en adelante)',
    rules: {
      after_rookie_draft: 'Abrir después del draft de novatos',
      open: 'Abiertos toda la pretemporada',
      on_date: 'Abrir en una fecha',
    },
    hint: {
      after_rookie_draft: 'Ningún reclamo ni alta desde el final de la temporada hasta que termine el draft de novatos, para que nadie se lleve a los novatos antes del draft.',
      open: 'Reclamos y altas toda la pretemporada, incluso con el draft de novatos pendiente.',
      on_date: 'Cerrados al terminar la temporada; se abren ese día, en la zona horaria de la liga.',
    },
    always: 'Antes del primer draft de una liga nueva no hay reclamos ni altas. Mientras están abiertos, funcionan igual que en temporada.',
    month: 'Mes',
    day: 'Día',
  },
} as const

/** Short summaries for the optional controls on the creation wizard's Draft step. */
export const DYNASTY_CREATION_OPTIONS_COPY = {
  en: {
    scoringAndRoster: 'Scoring and roster',
    startupOptions: 'Startup draft options',
    combinedStartup: 'One draft for rookies and veterans',
    splitStartup: 'Separate veteran and rookie drafts',
    devyStartup: 'Startup draft with devy rounds',
  },
  es: {
    scoringAndRoster: 'Puntuación y alineación',
    startupOptions: 'Opciones del draft inicial',
    combinedStartup: 'Un draft para novatos y veteranos',
    splitStartup: 'Drafts separados para veteranos y novatos',
    devyStartup: 'Draft inicial con rondas devy',
  },
} as const
