import { defineMessages } from '@/lib/i18n/messages'

/**
 * Chimmy's own tab: what the app says around an answer. The answer itself is Chimmy's and is never here,
 * and neither is a question the app writes FOR the model to read (those stay English on purpose where
 * they carry ids and grades; the short ones a person taps are translated).
 *
 * The English is the tab's English byte for byte.
 */
export const chimmyTabMessages = defineMessages({
  en: {
    reviewIn: (platform: string | null) => `Review roster ${platform ? `in ${platform}` : 'on your platform'}`,
    allLeagues: 'All leagues',

    /* ── The thread ── */
    you: 'You',
    earlier: ' · earlier',
    historyFailed: "Couldn't load your Chimmy history.",
    historyFailedBody: 'Try again, or ask something new below.',
    tryAgain: 'Try again',
    notAnswered: 'Chimmy did not answer that question.',
    questionBelow: 'Your question is back in the box below.',
    questionBack: 'Your question is back in the box.',
    askInOne: 'Ask in one of these leagues',
    askIn: (league: string) => `Ask in ${league}`,
    couldNotRead: 'Chimmy could not read your league for this answer.',
    connectedUsed: 'Connected rosters used',
    players: (n: number | null) => `${n} players`,
    unavailable: 'unavailable',
    askNext: 'Ask next',
    readingShot: 'Chimmy is reading your screenshot and checking available league evidence…',
    checking: 'Chimmy is checking your question and available evidence…',
    noMessage: 'Chimmy did not return a message.',

    /* ── Failures ── */
    verifyTitle: 'Confirm your email to ask Chimmy',
    verifyNote: 'your question is still in the box, so tap Continue to send it',
    failedIn: (league: string, why: string) => `Chimmy did not answer your question in ${league}. ${why}`,

    /* ── The box ── */
    screenshot: 'Screenshot',
    shotPreview: 'Attached screenshot preview',
    removeShot: 'Remove screenshot',
    attachShot: 'Attach screenshot',
    suggested: 'Suggested question',
    suggestedNote: 'Your unsent message is preserved. This screen also supplied a question:',
    addSuggested: 'Add suggested question',
    keepMine: 'Keep current message',
    costSummary: 'Summaries and free lookups cost nothing. Your included detailed answers are kept for when you want more.',
    costDeep: 'Free summaries and lookups cost nothing. Detailed answers use your daily allowance first; review the price before spending tokens.',

    /* ── What an answer cost ── */
    notCharged: 'Not charged',
    tokens: (n: number) => `${n} tokens`,
    modeDeep: 'Deep answer',
    modeSummary: 'Summary',

    /* ── Under the answer ── */
    pastChats: 'From your past chats',
    pastChatsHelp: 'Chimmy searched your earlier conversations for this answer',
    newer: 'Newer answer below ↓',
    ratingLabel: 'Was this answer useful?',
    useful: 'Useful',
    notUseful: 'Not useful',
    ratedUp: 'Noted, thanks.',
    ratedDown: "Noted. Tell me what I missed and I'll take another run at it.",
    copyLabel: 'Copy this answer',
    copy: 'Copy',
    copied: 'Copied',
    copySocial: 'Copy for socials',
    copyBlocked: 'Copy is blocked in this browser.',
    addPlayer: (name: string) => `Add ${name}?`,
    didIt: 'Did it',
    notDoingIt: 'Not doing it',
    noted: 'Noted. Chimmy learns from what you actually do.',
    notSaved: 'That did not save. Try again.',
    funOn: 'Fun mode is on: answers come with personality and a few emojis.',
    funOff: 'Turn on Fun mode for answers with personality and a few emojis.',
    fun: 'Fun 🎉',
    poweredBy: (who: string) => `Powered by ${who}`,
    via: (who: string) => `Via ${who}`,
    enlargeShotLabel: 'Enlarge attached screenshot',
    enlargeShot: 'Enlarge screenshot',
    shotNamed: (name: string | undefined) => 'Screenshot: ' + (name ?? 'attachment'),
    shotFull: (name: string | undefined) => 'Full screenshot: ' + (name ?? 'attachment'),
    shotDialog: 'Screenshot preview',
    closeShot: 'Close screenshot',

    /* ── Where it was read from ── */
    readFrom: (league: string | null) => `Read from ${league ?? 'your league'}`,
    neverSynced: 'never synced',
    syncUnknown: 'sync time unknown',
    syncedNow: 'synced just now',
    syncedMin: (n: number) => `synced ${n} min ago`,
    syncedHr: (n: number) => `synced ${n} hr ago`,
    syncedDays: (n: number) => `synced ${n} days ago`,
    refreshData: 'Refresh league data',
    refreshing: ' · refreshing…',
    refreshed: ' · refreshed — ask again to use the new data',
    refreshBusy: ' · a refresh is already running — try again in a minute',
    refreshFailed: " · couldn't refresh this league right now",
  },
  es: {
    reviewIn: (platform) => `Revisar la plantilla en ${platform ?? 'tu plataforma'}`,
    allLeagues: 'todas las ligas',

    you: 'Tú',
    earlier: ' · antes',
    historyFailed: 'No se pudo cargar tu historial con Chimmy.',
    historyFailedBody: 'Inténtalo de nuevo o pregunta algo nuevo abajo.',
    tryAgain: 'Reintentar',
    notAnswered: 'Chimmy no respondió esa pregunta.',
    questionBelow: 'Tu pregunta está de nuevo en el cuadro de abajo.',
    questionBack: 'Tu pregunta está de nuevo en el cuadro.',
    askInOne: 'Pregunta en una de estas ligas',
    askIn: (league) => `Preguntar en ${league}`,
    couldNotRead: 'Chimmy no pudo leer tu liga para esta respuesta.',
    connectedUsed: 'Plantillas conectadas que se usaron',
    players: (n) => `${n} ${n === 1 ? 'jugador' : 'jugadores'}`,
    unavailable: 'no disponible',
    askNext: 'Sigue preguntando',
    readingShot: 'Chimmy está leyendo tu captura y revisando los datos de tu liga…',
    checking: 'Chimmy está revisando tu pregunta y los datos disponibles…',
    noMessage: 'Chimmy no devolvió ningún mensaje.',

    verifyTitle: 'Confirma tu correo para preguntarle a Chimmy',
    verifyNote: 'tu pregunta sigue en el cuadro, así que toca Continuar para enviarla',
    failedIn: (league, why) => `Chimmy no respondió tu pregunta en ${league}. ${why}`,

    screenshot: 'Captura',
    shotPreview: 'Vista previa de la captura adjunta',
    removeShot: 'Quitar la captura',
    attachShot: 'Adjuntar una captura',
    suggested: 'Pregunta sugerida',
    suggestedNote: 'Tu mensaje sin enviar sigue ahí. Esta pantalla también trajo una pregunta:',
    addSuggested: 'Añadir la pregunta sugerida',
    keepMine: 'Dejar mi mensaje',
    costSummary: 'Los resúmenes y las consultas gratis no cuestan nada. Tus respuestas detalladas incluidas quedan guardadas para cuando quieras más.',
    costDeep: 'Los resúmenes y las consultas gratis no cuestan nada. Las respuestas detalladas usan primero las que tienes incluidas cada día; revisa el precio antes de gastar tokens.',

    notCharged: 'No se cobró',
    tokens: (n) => `${n} tokens`,
    modeDeep: 'Respuesta detallada',
    modeSummary: 'Resumen',

    pastChats: 'De tus chats anteriores',
    pastChatsHelp: 'Chimmy buscó en tus conversaciones anteriores para esta respuesta',
    newer: 'Hay una respuesta más nueva abajo ↓',
    ratingLabel: '¿Te sirvió esta respuesta?',
    useful: 'Me sirvió',
    notUseful: 'No me sirvió',
    ratedUp: 'Anotado, gracias.',
    ratedDown: 'Anotado. Dime qué me faltó y lo intento otra vez.',
    copyLabel: 'Copiar esta respuesta',
    copy: 'Copiar',
    copied: 'Copiado',
    copySocial: 'Copiar para redes',
    copyBlocked: 'Este navegador no deja copiar.',
    addPlayer: (name) => `¿Añadir a ${name}?`,
    didIt: 'Ya lo hice',
    notDoingIt: 'No lo haré',
    noted: 'Anotado. Chimmy aprende de lo que haces de verdad.',
    notSaved: 'No se guardó. Inténtalo de nuevo.',
    funOn: 'El modo divertido está activado: las respuestas traen personalidad y algunos emojis.',
    funOff: 'Activa el modo divertido para respuestas con personalidad y algunos emojis.',
    fun: 'Divertido 🎉',
    poweredBy: (who) => `Con tecnología de ${who}`,
    via: (who) => `Vía ${who}`,
    enlargeShotLabel: 'Ampliar la captura adjunta',
    enlargeShot: 'Ampliar la captura',
    shotNamed: (name) => `Captura: ${name ?? 'archivo adjunto'}`,
    shotFull: (name) => `Captura completa: ${name ?? 'archivo adjunto'}`,
    shotDialog: 'Vista previa de la captura',
    closeShot: 'Cerrar la captura',

    readFrom: (league) => `Leído de ${league ?? 'tu liga'}`,
    neverSynced: 'nunca se sincronizó',
    syncUnknown: 'no sabemos cuándo se sincronizó',
    syncedNow: 'sincronizado ahora mismo',
    syncedMin: (n) => `sincronizado hace ${n} min`,
    syncedHr: (n) => `sincronizado hace ${n} h`,
    syncedDays: (n) => `sincronizado hace ${n} días`,
    refreshData: 'Actualizar los datos de la liga',
    refreshing: ' · actualizando…',
    refreshed: ' · actualizado: pregunta de nuevo para usar los datos nuevos',
    refreshBusy: ' · ya hay una actualización en curso: inténtalo en un minuto',
    refreshFailed: ' · no se pudo actualizar esta liga por ahora',
  },
})

/**
 * Why Chimmy could not answer. Shown through `chimmyNoteText`: the panel keeps the English in state (it
 * decides from it whether to offer a retry), so each is translated where it is drawn.
 */
export const chimmyNoteMessages = defineMessages({
  en: {
    /** Chimmy's reply when a question names nothing in sports; written by the server, never charged. */
    offTopic:
      "That didn't look like a fantasy sports question to me, so I didn't run it — no tokens were spent. Try naming a player, team, league or week and I'll take another go.",
    verify: 'Verify your email to use Chimmy — open Settings, or go to /verify. Your question was not sent.',
    age: 'Confirm your date of birth in Settings to use Chimmy. Your question was not sent.',
    profile: 'Finish setting up your profile to use Chimmy. Your question was not sent.',
    noTokens: 'You are out of tokens, so this answer was not bought. Top up and ask again.',
    confirmSpend: 'Confirm the token spend and ask again.',
    switchedOff: "Chimmy's answers are switched off right now. Nothing was attempted.",
    couldNot: 'Chimmy could not answer that.',
    unreachable: 'Could not reach Chimmy. Check your connection.',
    tooLong: 'Chimmy took too long on that one.',
    tooMany: 'Too many questions at once. Give it a few seconds.',
    snagOurs: 'Chimmy hit a snag on our side.',
    snag: 'Chimmy hit a snag on that one.',
    notSpent: 'No tokens were spent — your question was not sent.',
    shotTooBig: 'Screenshot must be 5 MB or smaller.',
  },
  es: {
    offTopic:
      'Eso no me pareció una pregunta de deportes de fantasía, así que no la procesé y no gastaste tokens. Menciona un jugador, un equipo, una liga o una semana y lo intento de nuevo.',
    verify: 'Verifica tu correo para usar a Chimmy: abre Ajustes o ve a /verify. Tu pregunta no se envió.',
    age: 'Confirma tu fecha de nacimiento en Ajustes para usar a Chimmy. Tu pregunta no se envió.',
    profile: 'Termina de configurar tu perfil para usar a Chimmy. Tu pregunta no se envió.',
    noTokens: 'No te quedan tokens, así que esta respuesta no se compró. Compra más y pregunta de nuevo.',
    confirmSpend: 'Confirma el gasto de tokens y pregunta de nuevo.',
    switchedOff: 'Las respuestas de Chimmy están desactivadas por ahora. No se intentó nada.',
    couldNot: 'Chimmy no pudo responder eso.',
    unreachable: 'No se pudo contactar a Chimmy. Revisa tu conexión.',
    tooLong: 'Chimmy tardó demasiado con esa pregunta.',
    tooMany: 'Demasiadas preguntas a la vez. Espera unos segundos.',
    snagOurs: 'Chimmy tuvo un problema de nuestro lado.',
    snag: 'Chimmy tuvo un problema con esa pregunta.',
    notSpent: 'No se gastaron tokens: tu pregunta no se envió.',
    shotTooBig: 'La captura debe pesar 5 MB o menos.',
  },
})

/** Included answers, tokens and what happens when they run out (`planAllowanceView`, `outOfAnswers`). */
export const chimmyAllowanceMessages = defineMessages({
  en: {
    freeReleased: (used: number, limit: number) => `Not counted · ${used} of ${limit} free answers used today`,
    freeIncluded: (used: number, limit: number) => `Free daily answer · ${used} of ${limit} today`,
    freeSpent: (limit: number) => `Today's ${limit} free answers are used · this answer used tokens`,
    planReleased: (used: number, limit: number, plan: string) => `Not counted — ${used} of ${limit} ${plan} answers used today`,
    planIncluded: (used: number, limit: number, plan: string) => `Included with ${plan} · ${used} of ${limit} today`,
    planSpent: (limit: number, plan: string) => `${plan}'s ${limit} daily answers are used — this one used tokens`,

    noteFreeLeft: (left: number, limit: number) => `${left} of ${limit} free Chimmy answers left today.`,
    noteFreeNone: (limit: number) => `Today's ${limit} free Chimmy answers are used. They refill at midnight UTC.`,
    noteFreeExtra: (cost: number) => ` Extra answers cost ${cost} tokens, or use AF Pro.`,
    notePlanLeft: (left: number, limit: number, plan: string) => `Included with ${plan}: ${left} of ${limit} Chimmy answers left today.`,
    notePlanAfter: (cost: number) => ` After that, answers cost ${cost} tokens.`,
    notePlanNone: (limit: number, plan: string) => `Today's ${limit} ${plan} answers are used — they refill at midnight UTC.`,
    notePlanUntil: (cost: number) => ` Until then, answers cost ${cost} tokens.`,

    buyTokens: 'Buy tokens',
    getPro: 'Get AF Pro',
    planUsedTitle: (limit: number, plan: string) => `Today's ${limit} ${plan} answers are used`,
    planUsedIos: (plan: string) => `This answer was not bought. Your ${plan} answers refill at midnight UTC.`,
    planUsedBody: (plan: string) =>
      `You are out of tokens too, so this answer was not bought. Buy tokens to keep going now — your ${plan} answers refill at midnight UTC.`,
    outTitle: 'You are out of Chimmy answers',
    outIos: (free: number) =>
      `This answer was not bought. Your ${free} free ${free === 1 ? 'question comes' : 'questions come'} back at midnight UTC.`,
    outBody: (daily: number, free: number) =>
      `This answer was not bought — you are out of tokens. AF Pro includes ${daily} Chimmy answers a day, or buy tokens to keep going now. ` +
      `Your ${free} free ${free === 1 ? 'question comes' : 'questions come'} back at midnight UTC.`,
  },
  es: {
    freeReleased: (used, limit) => `No cuenta · ${used} de ${limit} respuestas gratis usadas hoy`,
    freeIncluded: (used, limit) => `Respuesta gratis del día · ${used} de ${limit} hoy`,
    freeSpent: (limit) => `Ya usaste tus ${limit} respuestas gratis de hoy · esta usó tokens`,
    planReleased: (used, limit, plan) => `No cuenta: ${used} de ${limit} respuestas de ${plan} usadas hoy`,
    planIncluded: (used, limit, plan) => `Incluida en ${plan} · ${used} de ${limit} hoy`,
    planSpent: (limit, plan) => `Ya usaste las ${limit} respuestas diarias de ${plan}: esta usó tokens`,

    noteFreeLeft: (left, limit) => `Te quedan ${left} de ${limit} respuestas gratis de Chimmy hoy.`,
    noteFreeNone: (limit) => `Ya usaste tus ${limit} respuestas gratis de Chimmy de hoy. Se renuevan a medianoche UTC.`,
    noteFreeExtra: (cost) => ` Las respuestas extra cuestan ${cost} tokens, o usa AF Pro.`,
    notePlanLeft: (left, limit, plan) => `Incluidas en ${plan}: te quedan ${left} de ${limit} respuestas de Chimmy hoy.`,
    notePlanAfter: (cost) => ` Después, cada respuesta cuesta ${cost} tokens.`,
    notePlanNone: (limit, plan) => `Ya usaste las ${limit} respuestas de ${plan} de hoy: se renuevan a medianoche UTC.`,
    notePlanUntil: (cost) => ` Hasta entonces, cada respuesta cuesta ${cost} tokens.`,

    buyTokens: 'Comprar tokens',
    getPro: 'Obtener AF Pro',
    planUsedTitle: (limit, plan) => `Ya usaste las ${limit} respuestas de ${plan} de hoy`,
    planUsedIos: (plan) => `Esta respuesta no se compró. Tus respuestas de ${plan} se renuevan a medianoche UTC.`,
    planUsedBody: (plan) =>
      `Tampoco te quedan tokens, así que esta respuesta no se compró. Compra tokens para seguir ahora; tus respuestas de ${plan} se renuevan a medianoche UTC.`,
    outTitle: 'No te quedan respuestas de Chimmy',
    outIos: (free) =>
      `Esta respuesta no se compró. ${free === 1 ? 'Tu pregunta gratis vuelve' : `Tus ${free} preguntas gratis vuelven`} a medianoche UTC.`,
    outBody: (daily, free) =>
      `Esta respuesta no se compró: no te quedan tokens. AF Pro incluye ${daily} respuestas de Chimmy al día, o compra tokens para seguir ahora. ` +
      `${free === 1 ? 'Tu pregunta gratis vuelve' : `Tus ${free} preguntas gratis vuelven`} a medianoche UTC.`,
  },
})

/** The questions offered under an answer (`lib/chimmy/followUps.ts`). Keyed by their English; one the app did not write is shown as it came. */
export const chimmyFollowUpEs: Readonly<Record<string, string>> = {
  'Set my best lineup for this week': 'Arma mi mejor alineación para esta semana',
  'How does my matchup look this week?': '¿Cómo va mi enfrentamiento de esta semana?',
  'What are my playoff odds?': '¿Qué probabilidades tengo de llegar a los playoffs?',
  'What moves would raise my playoff odds?': '¿Qué movimientos subirían mis probabilidades de playoffs?',
  'Who is the best pickup for my weakest spot?': '¿Qué agente libre cubriría mejor mi posición más débil?',
  'What counter-offer would make this trade better for me?': '¿Qué contraoferta me convendría más en este intercambio?',
  'Who should I root against this week?': '¿Contra quién debería ir esta semana?',
  "Who's hurt on my teams?": '¿Quién está lesionado en mis equipos?',
  'Find me a trade that fills my weakest spot': 'Búscame un intercambio que cubra mi posición más débil',
  'Grade the first trade idea for my lineup': 'Califica la primera idea de intercambio para mi alineación',
  'How much FAAB should I bid this week?': '¿Cuánto FAAB debería ofrecer esta semana?',
  'Which picks in my most recent bracket are still unresolved?': '¿Qué pronósticos de mi bracket más reciente siguen sin resolverse?',
  'How are my other brackets doing?': '¿Cómo van mis otros brackets?',
  'What does my latest result mean for this bracket?': '¿Qué significa mi último resultado para este bracket?',
  'How are my playoff odds across all my leagues?': '¿Qué probabilidades de playoffs tengo en todas mis ligas?',
  'Which of my matchups are coin flips this week?': '¿Cuáles de mis enfrentamientos están parejos esta semana?',
  'Which of my teams needs attention first?': '¿Cuál de mis equipos necesita atención primero?',
  'Compare my teams for dynasty outlook': 'Compara las perspectivas de mis equipos en dynasty',
  'Why is that team ahead?': '¿Por qué va adelante ese equipo?',
  'Should I accept my pending trade offers? Compare them against my roster and scoring.':
    '¿Debería aceptar mis ofertas de intercambio pendientes? Compáralas con mi plantilla y mi puntuación.',
  // The team comparison card's own buttons (components/chimmy/ChimmyPortfolioCard.tsx).
  'What about this week?': '¿Y esta semana?',
  'What about dynasty?': '¿Y en dynasty?',
  'What about the rest of this season?': '¿Y el resto de esta temporada?',
  'Compare my remaining teams': 'Compara los equipos que me faltan',
}
