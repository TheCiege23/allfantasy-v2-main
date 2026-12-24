import { defineMessages } from '@/lib/i18n/messages'

/** New copy for Settings › Import past seasons, Legal and Daily brief. The rest is in the shared dictionary. */

export const importsScreenMessages = defineMessages({
  en: {
    from: 'Bring in your leagues',
    fromDesc: 'Past seasons raise your rank and level. Without them you start at level 1.',
    withPast: 'Current league and past seasons',
    currentOnly: 'Current season only',
    imported: (n: number): string => (n === 1 ? '1 league imported' : `${n} leagues imported`),
    importAction: 'Import',
    importMore: 'Import another',
    connect: 'Connect',
    again: 'Import again',
    connectedAs: (name: string): string => `Connected as ${name}`,
    done: 'Imported',
    working: 'Importing',
    failed: 'Failed',
    failedDesc: 'The last import didn’t finish.',
    connected: 'Connected',
    statusUnknown: 'Couldn’t check your Sleeper import.',
    yourLeagues: 'Your leagues',
    showAll: (n: number): string => `Show all ${n}`,
    openLegacy: 'Open AF Legacy',
  },
  es: {
    from: 'Trae tus ligas',
    fromDesc: 'Las temporadas pasadas suben tu rango y tu nivel. Sin ellas empiezas en el nivel 1.',
    withPast: 'Liga actual y temporadas pasadas',
    currentOnly: 'Solo la temporada actual',
    imported: (n: number): string => (n === 1 ? '1 liga importada' : `${n} ligas importadas`),
    importAction: 'Importar',
    importMore: 'Importar otra',
    connect: 'Conectar',
    again: 'Importar de nuevo',
    connectedAs: (name: string): string => `Conectado como ${name}`,
    done: 'Importado',
    working: 'Importando',
    failed: 'Falló',
    failedDesc: 'La última importación no terminó.',
    connected: 'Conectado',
    statusUnknown: 'No pudimos comprobar tu importación de Sleeper.',
    yourLeagues: 'Tus ligas',
    showAll: (n: number): string => `Ver las ${n}`,
    openLegacy: 'Abrir AF Legacy',
  },
})

export const legalScreenMessages = defineMessages({
  en: {
    subtitle: 'What you agreed to, and the policies behind the app.',
    agreements: 'Your agreements',
    agreedOn: (date: string): string => `You agreed on ${date}.`,
    noDate: 'We don’t have a date on record for these.',
    age: 'Age requirement',
    ageConfirmed: 'Confirmed',
    policies: 'Policies',
    data: 'Your data',
    signupNote:
      'Everyone agrees to the fantasy sports notice (no gambling, no daily fantasy) and the Terms before an account is created.',
  },
  es: {
    subtitle: 'Lo que aceptaste y las políticas de la app.',
    agreements: 'Tus acuerdos',
    agreedOn: (date: string): string => `Los aceptaste el ${date}.`,
    noDate: 'No tenemos una fecha registrada para estos.',
    age: 'Requisito de edad',
    ageConfirmed: 'Confirmado',
    policies: 'Políticas',
    data: 'Tus datos',
    signupNote:
      'Todos aceptan el aviso de deportes de fantasía (sin apuestas ni fantasy diario) y los Términos antes de crear una cuenta.',
  },
})

export const briefScreenMessages = defineMessages({
  en: { high: 'High', medium: 'Medium', low: 'Low' },
  es: { high: 'alta', medium: 'media', low: 'baja' },
})
