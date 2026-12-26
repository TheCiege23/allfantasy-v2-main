import { defineMessages } from '@/lib/i18n/messages'

/**
 * Career Share — the season recap, the caption and the downloadable card
 * (components/core-app/screens/CareerShare.tsx).
 *
 * `outlook*` are the recap's next-season sentences. The route that picks one
 * (app/api/league/wrapped/route.ts) sends the English from HERE, and the screen
 * reads it back through `translateKnown`, so the two cannot drift apart.
 *
 * The card's labels are drawn on a canvas in fixed boxes: keep them short.
 * Level names ("Practice Squad", "All-Pro") are the product's own rank names and
 * stay as they are in every language, as on the dashboard.
 */
export const careerShareMessages = defineMessages({
  en: {
    // Header
    eyebrow: 'AllFantasy League Wrapped',
    title: 'Turn a season into a recap worth sharing',
    intro: 'Chimmy writes the caption; you decide whether it goes out.',
    neverPosts: 'AllFantasy never posts for you.',

    // League picker
    leagueTitle: 'League',
    noLeagues: 'No leagues detected on your account, so the card is your career only — not tied to one league.',
    detected: 'Detected from your account — nothing to type in.',

    // Recap
    recapTitle: (season: number | null) => (season == null ? 'Season recap' : `${season} recap`),
    myTeam: 'My team',
    commissioner: 'Commissioner',
    recapLoading: 'Building the recap from league history…',
    recapMissing: 'This league does not have enough imported history for a Wrapped recap yet.',
    teams: 'Teams',
    trades: 'Trades',
    changes: 'Changes',
    drafted: 'Drafted',
    record: 'Record',
    rank: 'Rank',
    leagueLeader: 'League leader:',
    leaderUnknown: 'standings not available yet',
    pointsFor: (points: string) => `${points} PF`,
    bestTrade: 'Best measured trade:',
    tradeWith: (partner: string) => `with ${partner}`,
    tradeGraded: 'graded from league history',
    tradeValue: (value: string) => `${value} value`,
    noTrade: 'No graded historical trade is available yet.',
    outlook: 'Next-season outlook:',
    outlookNoStandings: 'Import standings and current rosters to unlock a next-season outlook.',
    outlookContender: 'Contender: preserve weekly ceiling and use depth to target one difference-maker.',
    outlookInTheMix: 'In the mix: target lineup upgrades without draining future draft flexibility.',
    outlookRetool: 'Retool: prioritize young assets and picks while protecting cornerstone players.',
    outlookReset: 'Reset: review draft misses and target a stronger weekly floor next season.',

    // Career stats
    statsTitle: "What's going on it",
    level: 'Level',
    xp: 'XP',
    titles: 'Titles',
    statsEmpty:
      'We hold no scored career history for you yet, so the card below will be thin. Import past seasons and it fills in — nothing here is a placeholder.',
    statsAuto: 'Pulled from your imported history automatically. No load step, no username to re-enter.',

    // Caption options
    styleTitle: 'Caption style',
    styleBalanced: 'Balanced',
    styleHype: 'Hype',
    styleFunny: 'Funny',
    styleHumble: 'Humble',
    styleTrashTalk: 'Trash talk',
    styleClean: 'Clean',
    platformTitle: 'Platform',
    platformNote: "Character limits are the platform's own. The caption is checked against the one you pick.",

    // Generate
    write: 'Write my caption',
    regenerate: 'Regenerate',
    chimmyWriting: 'Chimmy is writing…',
    writing: 'Writing…',
    withCost: (label: string, cost: number) => `${label} · ${cost}`,
    costTokens: (cost: number) => `${cost} tokens per caption, including each regenerate.`,
    costIncluded: 'Captions are included in your plan — this does not spend tokens.',
    reward: (tokens: number, oncePerDay: boolean) =>
      `Sharing earns ${tokens} ${tokens === 1 ? 'token' : 'tokens'}${oncePerDay ? ', once per day.' : '.'}`,

    // Caption
    captionTitle: 'Caption',
    limitTitle: (limit: number, platform: string) => `${limit}-character limit on ${platform}`,
    captionPlaceholder: 'Press “Write my caption” and edit whatever comes back. Nothing posts on its own.',
    overLimit: (over: number, platform: string) =>
      `${over} character${over === 1 ? '' : 's'} over the limit for ${platform}. Trim it, or switch platform — nothing is truncated for you.`,
    captionStatus: (status: number) => `Caption service returned ${status}.`,
    captionEmpty: 'The caption service returned nothing to show.',
    captionRetry: 'Nothing was spent — try again in a moment.',
    captionFailed: 'Something went wrong writing that caption. Nothing was spent.',
    copyCaption: 'Copy caption',
    copied: 'Copied',

    // Card
    cardTitle: 'Card',
    aspectSquare: 'Square',
    aspectStory: 'Story',
    aspectWide: 'Wide',
    cardNocturne: 'Nocturne',
    cardMono: 'Mono',
    cardGold: 'Gold',
    cardLeague: (league: string | null) => `${league ?? 'Career'} · Wrapped`,
    cardLevel: (level: number) => `LVL ${level}`,
    cardUnranked: 'UNRANKED',
    cardYourCareer: 'Your career',
    cardRecord: 'record',
    cardTrades: 'trades',
    cardPicks: 'draft picks',
    cardTitles: (n: number): string => (n === 1 ? 'title' : 'titles'),
    cardSeasons: (n: number): string => (n === 1 ? 'season' : 'seasons'),
    downloadPng: 'Download PNG',
    creatingPng: 'Creating PNG…',
    downloadAnimation: 'Download animation',
    creatingAnimation: 'Creating animation…',
    copyCardText: 'Copy card text',
    cardTextCopied: 'Card text copied',
    back: 'Back to your career',
    animationNote:
      'Animation downloads as MP4 when the browser supports it, WebM otherwise, with automatic PNG fallback.',
    copyNote: 'Copy what you want and post it yourself — nothing here is connected to your social accounts.',

    // The downloaded image and video
    imageBrand: 'ALLFANTASY LEAGUE WRAPPED',
    imageLeague: 'Your league',
    imageManager: 'Manager edition',
    imageCommissioner: 'Commissioner edition',
    imageRecord: 'RECORD',
    imageTrades: 'TRADES',
    imageMoves: 'ROSTER MOVES',
    imagePicks: 'DRAFT PICKS',
    imageTeams: 'TEAMS',
    imageChanges: 'ROSTER CHANGES',
    imageDrafted: 'DRAFTED',
    imageFooterManager: 'Your next season starts with the next decision.',
    imageFooterCommissioner: 'Built for every manager in the league.',
    imageLeader: (team: string, record: string) => `League leader: ${team} · ${record}`,

    // Download problems
    noCanvas: 'Your browser could not create the share card.',
    imageBlocked: 'The image could not be created in this browser.',
    imageFailed: 'The image could not be created.',
    cardBlocked: 'The share card could not be created in this browser.',
    cardFailed: 'The share card could not be created.',
    pngInstead: (reason: string) => `${reason} A PNG was downloaded automatically.`,
    noRecorder: 'This browser cannot record an animated card.',
    noVideoFormat: 'This browser does not provide a supported MP4 or WebM recorder.',
    animationFailed: 'The animated card could not be created.',
  },
  es: {
    eyebrow: 'Resumen de liga de AllFantasy',
    title: 'Convierte una temporada en un resumen que valga la pena compartir',
    intro: 'Chimmy escribe el texto; tú decides si se publica.',
    neverPosts: 'AllFantasy nunca publica por ti.',

    leagueTitle: 'Liga',
    noLeagues:
      'No detectamos ligas en tu cuenta, así que la tarjeta es solo de tu trayectoria, sin una liga en particular.',
    detected: 'Detectadas desde tu cuenta: no tienes que escribir nada.',

    recapTitle: (season) => (season == null ? 'Resumen de la temporada' : `Resumen ${season}`),
    myTeam: 'Mi equipo',
    commissioner: 'Comisionado',
    recapLoading: 'Armando el resumen con el historial de la liga…',
    recapMissing: 'Esta liga todavía no tiene suficiente historial importado para un resumen.',
    teams: 'Equipos',
    trades: 'Intercambios',
    changes: 'Movimientos',
    drafted: 'Elegidos',
    record: 'Récord',
    rank: 'Puesto',
    leagueLeader: 'Líder de la liga:',
    leaderUnknown: 'la clasificación aún no está disponible',
    pointsFor: (points) => `${points} PF`,
    bestTrade: 'Mejor intercambio medido:',
    tradeWith: (partner) => `con ${partner}`,
    tradeGraded: 'evaluado con el historial de la liga',
    tradeValue: (value) => `${value} de valor`,
    noTrade: 'Todavía no hay ningún intercambio evaluado en el historial.',
    outlook: 'Perspectiva para la próxima temporada:',
    outlookNoStandings: 'Importa la clasificación y las plantillas actuales para ver tu perspectiva.',
    outlookContender: 'Candidato: conserva tu techo semanal y usa la profundidad para traer a una estrella.',
    outlookInTheMix: 'En la pelea: mejora tu alineación sin gastar tus futuras selecciones de draft.',
    outlookRetool: 'A reconstruir: prioriza jóvenes y selecciones, y protege a tus pilares.',
    outlookReset: 'A reiniciar: revisa los errores del draft y busca un piso semanal más alto.',

    statsTitle: 'Lo que lleva',
    level: 'Nivel',
    xp: 'XP',
    titles: 'Títulos',
    statsEmpty:
      'Todavía no tenemos historial con puntos de tu trayectoria, así que la tarjeta tendrá pocos datos. Importa temporadas pasadas y se irá completando: aquí no hay datos de relleno.',
    statsAuto:
      'Sale automáticamente de tu historial importado. No hay que cargar nada ni volver a escribir tu usuario.',

    styleTitle: 'Estilo del texto',
    styleBalanced: 'Equilibrado',
    styleHype: 'Eufórico',
    styleFunny: 'Divertido',
    styleHumble: 'Humilde',
    styleTrashTalk: 'Provocador',
    styleClean: 'Sobrio',
    platformTitle: 'Plataforma',
    platformNote: 'Los límites de caracteres son los de cada plataforma. El texto se revisa con el de la que elijas.',

    write: 'Escribir mi texto',
    regenerate: 'Escribir otro',
    chimmyWriting: 'Chimmy está escribiendo…',
    writing: 'Escribiendo…',
    withCost: (label, cost) => `${label} · ${cost}`,
    costTokens: (cost) => `${cost} ${cost === 1 ? 'token' : 'tokens'} por texto, también cada vez que pidas otro.`,
    costIncluded: 'Los textos están incluidos en tu plan: esto no gasta tokens.',
    reward: (tokens, oncePerDay) =>
      `Compartir te da ${tokens} ${tokens === 1 ? 'token' : 'tokens'}${oncePerDay ? ', una vez al día.' : '.'}`,

    captionTitle: 'Texto',
    limitTitle: (limit, platform) => `Límite de ${limit} caracteres en ${platform}`,
    captionPlaceholder: 'Toca «Escribir mi texto» y edita lo que salga. Nada se publica solo.',
    overLimit: (over, platform) =>
      `${over} ${over === 1 ? 'carácter' : 'caracteres'} por encima del límite de ${platform}. Acórtalo o cambia de plataforma: no recortamos nada por ti.`,
    captionStatus: (status) => `El servicio de textos respondió con el error ${status}.`,
    captionEmpty: 'El servicio de textos no devolvió nada.',
    captionRetry: 'No se gastó nada: inténtalo de nuevo en un momento.',
    captionFailed: 'Algo salió mal al escribir el texto. No se gastó nada.',
    copyCaption: 'Copiar texto',
    copied: 'Copiado',

    cardTitle: 'Tarjeta',
    aspectSquare: 'Cuadrada',
    aspectStory: 'Historia',
    aspectWide: 'Horizontal',
    cardNocturne: 'Nocturna',
    cardMono: 'Mono',
    cardGold: 'Dorada',
    cardLeague: (league) => `${league ?? 'Trayectoria'} · Resumen`,
    cardLevel: (level) => `NIVEL ${level}`,
    cardUnranked: 'SIN NIVEL',
    cardYourCareer: 'Tu trayectoria',
    cardRecord: 'récord',
    cardTrades: 'intercambios',
    cardPicks: 'elegidos',
    cardTitles: (n) => (n === 1 ? 'título' : 'títulos'),
    cardSeasons: (n) => (n === 1 ? 'temporada' : 'temporadas'),
    downloadPng: 'Descargar PNG',
    creatingPng: 'Creando PNG…',
    downloadAnimation: 'Descargar animación',
    creatingAnimation: 'Creando animación…',
    copyCardText: 'Copiar texto de la tarjeta',
    cardTextCopied: 'Texto de la tarjeta copiado',
    back: 'Volver a tu trayectoria',
    animationNote:
      'La animación se descarga en MP4 si el navegador lo permite, o en WebM si no. Si ninguno funciona, se descarga un PNG.',
    copyNote: 'Copia lo que quieras y publícalo tú: nada de esto está conectado a tus redes sociales.',

    imageBrand: 'RESUMEN DE LIGA DE ALLFANTASY',
    imageLeague: 'Tu liga',
    imageManager: 'Edición de mánager',
    imageCommissioner: 'Edición de comisionado',
    imageRecord: 'RÉCORD',
    imageTrades: 'INTERCAMBIOS',
    imageMoves: 'MOVIMIENTOS',
    imagePicks: 'ELEGIDOS',
    imageTeams: 'EQUIPOS',
    imageChanges: 'MOVIMIENTOS',
    imageDrafted: 'ELEGIDOS',
    imageFooterManager: 'Tu próxima temporada empieza con la próxima decisión.',
    imageFooterCommissioner: 'Hecho para todos los mánagers de la liga.',
    imageLeader: (team, record) => `Líder de la liga: ${team} · ${record}`,

    noCanvas: 'Tu navegador no pudo crear la tarjeta.',
    imageBlocked: 'No se pudo crear la imagen en este navegador.',
    imageFailed: 'No se pudo crear la imagen.',
    cardBlocked: 'No se pudo crear la tarjeta en este navegador.',
    cardFailed: 'No se pudo crear la tarjeta.',
    pngInstead: (reason) => `${reason} Descargamos un PNG en su lugar.`,
    noRecorder: 'Este navegador no puede grabar una tarjeta animada.',
    noVideoFormat: 'Este navegador no puede grabar en MP4 ni en WebM.',
    animationFailed: 'No se pudo crear la tarjeta animada.',
  },
})
