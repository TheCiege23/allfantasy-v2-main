/**
 * Copy for the three-question create flow (`components/create-league-v2/QuickCreate.tsx`), English
 * and Spanish side by side so the two cannot drift. Approved mockup: artifacts/simplify-phase2
 * (owner, 2026-12-03 — classics first, out-of-season formats greyed with when they return).
 *
 * Kept out of `lib/i18n/translations*.ts` for the same reason the landing copy is: one small module a
 * reviewer can read whole, rather than forty keys scattered through a 6,000-line map.
 */

export type QuickCreateLang = 'en' | 'es'

type ClassicId = 'redraft' | 'dynasty' | 'keeper' | 'best_ball'

export type QuickCreateCopy = {
  start: { title: string; sub: string; join: [string, string]; bring: [string, string]; create: [string, string] }
  back: string
  /** The way out of the whole flow, on every screen (the page hides the app's header and tabs). */
  close: string
  /** The progress dots, read aloud. Questions, not steps: the full wizard counts its own steps. `{{n}}` */
  progress: string
  sport: { title: string; sub: string; names: Record<string, string>; hints: Record<string, string> }
  format: { title: string; sub: string; classics: Record<ClassicId, [string, string]>; more: [string, string] }
  more: { title: string; sub: string; laterLabel: string }
  /** "Back Mar 8" / "Back for 2027" — `{{date}}` and `{{season}}` are filled in by the component. */
  backOn: string
  backFor: string
  name: {
    title: string
    sub: string
    label: string
    placeholder: string
    defaultsLabel: string
    /** `{{teams}}`, `{{scoring}}`, `{{draft}}` */
    defaults: string
    defaultsNoDraft: string
    create: string
    creating: string
    changeLater: string
    allSettings: string
    /** Create found something only the full wizard can fix. `{{issue}}` */
    handoff: string
  }
  draftTypes: Record<string, string>
}

export const QUICK_CREATE_COPY: Record<QuickCreateLang, QuickCreateCopy> = {
  en: {
    start: {
      title: 'What do you want to do?',
      sub: 'Pick one. You can always do the others later.',
      join: ['Join a league', 'I have an invite link or code'],
      bring: ['Bring my league', 'Move it from Sleeper or ESPN'],
      create: ['Start a new league', 'Three questions, about a minute'],
    },
    back: 'Back',
    close: 'Close',
    progress: 'Question {{n}} of 3',
    sport: {
      title: 'Which sport?',
      sub: 'Tap one to keep going.',
      names: { NFL: 'Football', NBA: 'Basketball', NHL: 'Hockey', MLB: 'Baseball', NCAAF: 'College football', NCAAB: 'College basketball', SOCCER: 'Soccer' },
      hints: { NFL: 'NFL', NBA: 'NBA', NHL: 'NHL', MLB: 'MLB', NCAAF: 'NCAA', NCAAB: 'NCAA', SOCCER: 'Premier League and more' },
    },
    format: {
      title: 'What kind of league?',
      sub: "Not sure? Pick Redraft. It's what most leagues play.",
      classics: {
        redraft: ['Redraft', 'Draft a new team every season'],
        dynasty: ['Dynasty', 'Keep your whole roster, year after year'],
        keeper: ['Keeper', 'Keep a few players each season'],
        best_ball: ['Best ball', "Draft and you're done. Your best lineup is set for you"],
      },
      more: ['Try something different', 'Survivor, Guilly, Big Brother and more'],
    },
    more: {
      title: 'Try something different',
      sub: "Formats you won't find anywhere else. We run the weekly chores for you.",
      laterLabel: 'Need a full season',
    },
    backOn: 'Back {{date}}',
    backFor: 'Back for {{season}}',
    name: {
      title: 'Name your league',
      sub: 'Your managers see this on every screen.',
      label: 'League name',
      placeholder: 'Sunday Funday',
      defaultsLabel: "We'll start you with",
      defaults: '{{teams}} teams, {{scoring}} scoring and a {{draft}} draft. You pick the draft date after your league joins.',
      defaultsNoDraft: '{{teams}} teams and {{scoring}} scoring. You pick the draft date after your league joins.',
      create: 'Create league',
      creating: 'Creating…',
      changeLater: 'You can change any of this until the draft.',
      allSettings: 'Set everything up now instead',
      handoff: 'One thing to fix before your league can be created: {{issue}}',
    },
    draftTypes: { snake: 'snake', linear: 'linear', auction: 'auction', '3rr': 'third-round reversal' },
  },
  es: {
    start: {
      title: '¿Qué quieres hacer?',
      sub: 'Elige una opción. Siempre puedes hacer las otras después.',
      join: ['Unirme a una liga', 'Tengo un enlace o código de invitación'],
      bring: ['Traer mi liga', 'Muévela desde Sleeper o ESPN'],
      create: ['Crear una liga nueva', 'Tres preguntas, más o menos un minuto'],
    },
    back: 'Atrás',
    close: 'Cerrar',
    progress: 'Pregunta {{n}} de 3',
    sport: {
      title: '¿Qué deporte?',
      sub: 'Toca uno para continuar.',
      names: { NFL: 'Fútbol americano', NBA: 'Baloncesto', NHL: 'Hockey', MLB: 'Béisbol', NCAAF: 'Fútbol americano universitario', NCAAB: 'Baloncesto universitario', SOCCER: 'Fútbol' },
      hints: { NFL: 'NFL', NBA: 'NBA', NHL: 'NHL', MLB: 'MLB', NCAAF: 'NCAA', NCAAB: 'NCAA', SOCCER: 'Premier League y más' },
    },
    format: {
      title: '¿Qué tipo de liga?',
      sub: '¿No sabes? Elige Redraft. Es lo que juega la mayoría.',
      classics: {
        redraft: ['Redraft', 'Un draft nuevo cada temporada'],
        dynasty: ['Dynasty', 'Conserva todo tu roster, año tras año'],
        keeper: ['Keeper', 'Conserva algunos jugadores cada temporada'],
        best_ball: ['Best ball', 'Haces el draft y listo. Tu mejor alineación se arma sola'],
      },
      more: ['Prueba algo distinto', 'Survivor, Guilly, Big Brother y más'],
    },
    more: {
      title: 'Prueba algo distinto',
      sub: 'Formatos que no encontrarás en otro lado. Nosotros hacemos las tareas de cada semana.',
      laterLabel: 'Necesitan una temporada completa',
    },
    backOn: 'Vuelve el {{date}}',
    backFor: 'Vuelve en {{season}}',
    name: {
      title: 'Ponle nombre a tu liga',
      sub: 'Tus managers lo ven en cada pantalla.',
      label: 'Nombre de la liga',
      placeholder: 'Domingo de Fantasy',
      defaultsLabel: 'Empiezas con',
      defaults: '{{teams}} equipos, puntuación {{scoring}} y draft {{draft}}. La fecha del draft la eliges cuando tu liga se una.',
      defaultsNoDraft: '{{teams}} equipos y puntuación {{scoring}}. La fecha del draft la eliges cuando tu liga se una.',
      create: 'Crear liga',
      creating: 'Creando…',
      changeLater: 'Puedes cambiar todo esto hasta el draft.',
      allSettings: 'Prefiero configurarlo todo ahora',
      handoff: 'Falta una cosa para poder crear tu liga: {{issue}}',
    },
    draftTypes: { snake: 'snake', linear: 'lineal', auction: 'por subasta', '3rr': 'con reversa en la tercera ronda' },
  },
}

export function quickCreateCopy(language: string | null | undefined): QuickCreateCopy {
  return language === 'es' ? QUICK_CREATE_COPY.es : QUICK_CREATE_COPY.en
}

export function fillCopy(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}
