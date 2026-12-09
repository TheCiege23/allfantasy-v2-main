/** A winner asking for a player from the team they beat is asking for a matchup decision. */
export function isPostWinPickupQuestion(question: string): boolean {
  const q = question.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const result = /\b(?:i won|we won|(?:who|whom|the team|the opponent) (?:i|we) beat|i defeated|we defeated|gane|ganamos|a quien le gane|equipo que venci)\b/.test(q)
  const action = /\b(?:who|which player|what player|a quien|que jugador)\b[\s\S]{0,80}\b(?:take|pick|steal|claim|add|grab|target|elijo|tomar|robar|reclamar|elegir|agregar)\b/.test(q)
  return result && action && !/\b(?:waiver wire|free agents?|off waivers|trade for|in the draft|rookie draft)\b/.test(q)
}

/** Read only the week attached to the result. A target such as "for Week 14" is not the source. */
export function postWinPickupSourceWeek(question: string): number | null {
  const q = question.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const beforeAsk = q.split(/[.!?;]|\b(?:who should|which player|what player|for week|for next week|para la semana|a quien debo|que jugador)\b/)
  for (const clause of beforeAsk) {
    const result = clause.match(/\b(?:i (?:just )?(?:won|beat|defeated)|we (?:just )?(?:won|beat|defeated)|gane|ganamos|venci|vencimos)\b[^,]{0,90}?\b(?:week|semana)\s*(\d{1,2})\b/)
    const week = Number(result?.[1])
    if (Number.isInteger(week) && week >= 1 && week <= 60) return week
  }
  return null
}

export function postWinPickupRequest(question: string, previousUserQuestion?: string) {
  const sourceWeek = postWinPickupSourceWeek(question)
  if (isPostWinPickupQuestion(question) || (sourceWeek != null && previousUserQuestion && isPostWinPickupQuestion(previousUserQuestion))) {
    return { sourceWeek }
  }
  return null
}
