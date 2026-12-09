/** A winner asking for a player from the team they beat is asking for a matchup decision. */
export function isPostWinPickupQuestion(question: string): boolean {
  const q = question.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const result = /\b(?:i won|we won|(?:who|whom|the team|the opponent) (?:i|we) beat|i defeated|we defeated|gane|ganamos|a quien le gane|equipo que venci)\b/.test(q)
  const action = /\b(?:who|which player|what player|a quien|que jugador)\b[\s\S]{0,80}\b(?:take|pick|steal|claim|add|grab|target|elijo|tomar|robar|reclamar|elegir|agregar)\b/.test(q)
  return result && action && !/\b(?:waiver wire|free agents?|off waivers|trade for|in the draft|rookie draft)\b/.test(q)
}
