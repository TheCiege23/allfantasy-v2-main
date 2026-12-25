import { defineMessages } from '@/lib/i18n/messages'

/**
 * The fixed sentences a Chimmy confirm card arrives with, and how a confirm ends (`lib/chimmy/actions/*`).
 * The server writes them once, in English, for the card and for the model that reads the same card, so
 * the English here is theirs byte for byte: `actionCardText` finds a sentence by it. The ones that carry
 * a name, a week or a number are in `lib/chimmy/actions/cardText.ts`.
 */
export const chimmyActionCardMessages = defineMessages({
  en: {
    /* ── Titles ── */
    settings: 'Change league settings',
    recommended: 'Turn on the recommended automations',
    runIt: 'Let AllFantasy run the league',
    handsOn: 'Switch to hands-on (nothing runs on its own)',
    stopHandover: 'Stop handing over quiet teams',
    handover: 'Hand over quiet teams',
    queue: 'Update your draft queue',

    /* ── Setting names ── */
    leagueName: 'League name',
    waiverType: 'Waiver type',
    faabBudget: 'FAAB budget',
    minBid: 'Minimum FAAB bid',
    reviewPeriod: 'Trade review period',
    deadline: 'Trade deadline',
    playoffTeams: 'Playoff teams',
    playoffStart: 'Playoffs start',
    irSlots: 'IR slots',

    /* ── Setting values ── */
    notSet: 'not set',
    noReview: 'no review period',
    noDeadline: 'no deadline',
    faab: 'FAAB bidding',
    rolling: 'Rolling waivers',
    reverse: 'Reverse standings',

    /* ── Lines and warnings ── */
    stopHandoverLine: 'Stop handing quiet teams to AllFantasy (teams already handed over stay that way until their owner is back)',
    handoverEnds: 'It ends for a team the moment its owner saves a lineup. Idle time counts from when you switch this on.',
    midSeason: 'The season has started. This applies from now on, to every team, and is announced in the league. Tap Confirm, then confirm again.',
    queueOnly: 'Your queue only: this never makes a pick.',
    reviewInstant: 'If they accept, it processes under your league settings with no review.',
    reviewCommissioner: 'If they accept, your commissioner reviews it before it processes.',
    reviewVote: 'If they accept, the league votes on it before it processes.',

    /* ── How a confirm ends: any card ── */
    signIn: 'Sign in to confirm this.',
    expired: 'This card expired, so nothing was changed. Ask Chimmy again for a fresh one.',
    unverified: "This card couldn't be verified, so nothing was changed.",
    otherAccount: 'This card belongs to a different account, so nothing was changed.',
    notRecorded: "This couldn't be recorded just now, so nothing was changed. Try again in a moment.",
    already: 'Already done.',
    processing: 'This is already being processed — tap again in a moment to see how it went.',
    used: 'This card was already used. Ask Chimmy again for a fresh one.',
    wrong: 'Something went wrong while applying this. Check your league before trying again.',
    wrongFresh: 'Something went wrong while applying this. Check your league before trying again — ask Chimmy for a fresh card if nothing changed.',
    noAnswer: 'No answer from AllFantasy. Tap Confirm again to check — it will never run twice.',
    unreachable: "Couldn't reach AllFantasy. Tap Confirm again to check — it will never run twice.",
    notApplied: 'This card could not be applied.',
    notLineup: 'Not a lineup action.',
    notTrade: 'Not a trade action.',

    /* ── Settings and automations ── */
    leagueChanged: 'Your league changed since this card was made, so nothing was saved. Ask Chimmy again for a fresh card.',
    commishSettings: 'Only the commissioner can change league settings, so nothing was saved.',
    commishAutomations: 'Only the commissioner can change automations, so nothing was saved.',
    noLeague: 'That league could not be found, so nothing was saved.',
    notNative: 'Nothing was saved: this league is not run by AllFantasy.',
    seasonStartedTwoTaps: 'The season has started since this card was made, so nothing was saved. Ask Chimmy again — the new card will ask you to confirm the mid-season change.',
    seasonStarted: 'The season has started since this card was made, so nothing was saved. Ask Chimmy again for a fresh card.',
    ruleInPlace: 'That rule is already in place, so nothing was saved.',
    noHandover: 'Saved — quiet teams are no longer handed over.',

    /* ── Draft queue ── */
    queueChanged: 'Your queue changed since this card was made, so nothing was saved. Ask Chimmy again for a fresh card.',
    noDraftRoom: "You can't use this league's draft room, so nothing was saved.",
    otherDraft: 'A different draft is current now, so nothing was saved. Ask Chimmy again.',
    draftOver: 'This draft is over, so nothing was saved.',

    /* ── Trade offers ── */
    sent: 'Offer sent — they will see it in their Trades tab.',
    tradeNotYours: "That trade card isn't for your team in this league.",
    noManager: 'Nothing was sent: that team no longer has an AllFantasy manager to receive it.',
    notTwoTeam: 'Nothing was sent: the card does not describe a two-team trade.',
  },
  es: {
    settings: 'Cambiar ajustes de la liga',
    recommended: 'Activar las automatizaciones recomendadas',
    runIt: 'Dejar que AllFantasy lleve la liga',
    handsOn: 'Pasar a modo manual (nada se hace solo)',
    stopHandover: 'Dejar de pasar los equipos sin actividad',
    handover: 'Pasar los equipos sin actividad',
    queue: 'Actualizar tu cola del draft',

    leagueName: 'Nombre de la liga',
    waiverType: 'Tipo de reclamos',
    faabBudget: 'Presupuesto FAAB',
    minBid: 'Puja mínima de FAAB',
    reviewPeriod: 'Periodo de revisión de intercambios',
    deadline: 'Fecha límite de intercambios',
    playoffTeams: 'Equipos en los playoffs',
    playoffStart: 'Inicio de los playoffs',
    irSlots: 'Puestos de IR',

    notSet: 'sin definir',
    noReview: 'sin periodo de revisión',
    noDeadline: 'sin fecha límite',
    faab: 'Pujas con FAAB',
    rolling: 'Turnos rotativos',
    reverse: 'Orden inverso a la clasificación',

    stopHandoverLine: 'Dejar de pasar a AllFantasy los equipos sin actividad (los que ya se pasaron siguen así hasta que vuelva su dueño)',
    handoverEnds: 'Termina para un equipo en cuanto su dueño guarda una alineación. El tiempo sin actividad cuenta desde que lo activas.',
    midSeason: 'La temporada ya empezó. Esto se aplica desde ahora, a todos los equipos, y se anuncia en la liga. Toca Confirmar y vuelve a confirmar.',
    queueOnly: 'Solo tu cola: esto nunca elige por ti.',
    reviewInstant: 'Si aceptan, se procesa según los ajustes de tu liga, sin revisión.',
    reviewCommissioner: 'Si aceptan, tu comisionado lo revisa antes de procesarse.',
    reviewVote: 'Si aceptan, la liga lo vota antes de procesarse.',

    signIn: 'Inicia sesión para confirmar esto.',
    expired: 'Esta tarjeta venció, así que no se cambió nada. Pídele otra a Chimmy.',
    unverified: 'No se pudo verificar esta tarjeta, así que no se cambió nada.',
    otherAccount: 'Esta tarjeta es de otra cuenta, así que no se cambió nada.',
    notRecorded: 'No se pudo registrar en este momento, así que no se cambió nada. Inténtalo de nuevo en un momento.',
    already: 'Ya está hecho.',
    processing: 'Esto ya se está procesando: toca otra vez en un momento para ver cómo quedó.',
    used: 'Esta tarjeta ya se usó. Pídele otra a Chimmy.',
    wrong: 'Algo salió mal al aplicar esto. Revisa tu liga antes de intentarlo de nuevo.',
    wrongFresh: 'Algo salió mal al aplicar esto. Revisa tu liga antes de intentarlo de nuevo; si no cambió nada, pídele otra tarjeta a Chimmy.',
    noAnswer: 'AllFantasy no respondió. Toca Confirmar otra vez para comprobarlo: nunca se hace dos veces.',
    unreachable: 'No se pudo contactar con AllFantasy. Toca Confirmar otra vez para comprobarlo: nunca se hace dos veces.',
    notApplied: 'No se pudo aplicar esta tarjeta.',
    notLineup: 'No se pudo aplicar esta tarjeta.',
    notTrade: 'No se pudo aplicar esta tarjeta.',

    leagueChanged: 'Tu liga cambió desde que se hizo esta tarjeta, así que no se guardó nada. Pídele otra a Chimmy.',
    commishSettings: 'Solo el comisionado puede cambiar los ajustes de la liga, así que no se guardó nada.',
    commishAutomations: 'Solo el comisionado puede cambiar las automatizaciones, así que no se guardó nada.',
    noLeague: 'No se encontró esa liga, así que no se guardó nada.',
    notNative: 'No se guardó nada: AllFantasy no lleva esta liga.',
    seasonStartedTwoTaps: 'La temporada empezó después de hacer esta tarjeta, así que no se guardó nada. Pídele otra a Chimmy: te pedirá confirmar el cambio con la temporada en curso.',
    seasonStarted: 'La temporada empezó después de hacer esta tarjeta, así que no se guardó nada. Pídele otra a Chimmy.',
    ruleInPlace: 'Esa regla ya está puesta, así que no se guardó nada.',
    noHandover: 'Guardado: los equipos sin actividad ya no se pasan.',

    queueChanged: 'Tu cola cambió desde que se hizo esta tarjeta, así que no se guardó nada. Pídele otra a Chimmy.',
    noDraftRoom: 'No puedes usar la sala de draft de esta liga, así que no se guardó nada.',
    otherDraft: 'Ahora hay otro draft en curso, así que no se guardó nada. Pregúntale de nuevo a Chimmy.',
    draftOver: 'Este draft ya terminó, así que no se guardó nada.',

    sent: 'Oferta enviada: la verán en su pestaña de Intercambios.',
    tradeNotYours: 'Esa tarjeta de intercambio no es para tu equipo en esta liga.',
    noManager: 'No se envió nada: ese equipo ya no tiene un mánager de AllFantasy que la reciba.',
    notTwoTeam: 'No se envió nada: la tarjeta no describe un intercambio entre dos equipos.',
  },
})
