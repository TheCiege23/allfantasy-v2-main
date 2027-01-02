/** Only self-contained requests may leave the tool loop for the small writer. */
export type CostLane = 'writer' | 'standard' | 'premium'

export function costLane(text: string): CostLane {
  const q = text.trim().toLowerCase().replace(/\s+/g, ' ')
  // Follow-ups, mixed intent, corrections, and consequential analysis keep the full model.
  if (q.length > 340 || /[{}<>]|\b(?:trade|accept|decline|start|sit|drop|add|pickup|bid|buy|sell|cut|counter|rank|compare|vs|versus|deep|analyze|analyse|analysis|rebuild|strategy|research|detailed|evaluate|predict|valuation|optimi[sz]e|injury|injured|news|money|payout|veto|change|delete|remove|set|submit|post|send|why|should|recommend|would|best|who to|instead|again|análisis|recomienda|alineación|intercambio)\b/.test(q)) return 'premium'
  if (/^(?:what (?:is|are)|explain|how (?:does|do)|define) (?:a |an |the )?(?:snake draft|auction draft|superflex|ppr|half ppr|faab|waiver priority|keeper league|dynasty league|redraft league|daily fantasy|best ball|bye week|taxi squad|flex spot|salary cap)(?: work| mean| in fantasy (?:football|basketball|baseball)| in simple terms)?[?.!]?$/.test(q) ||
      /^(?:write|draft|create) (?:a |an )?(?:short |friendly |funny )?(?:league welcome message|draft reminder|league announcement|lineup reminder|draft invitation|league invitation)(?: for (?:my|our|the) (?:fantasy )?league)?[!.]?$/.test(q) ||
      /^(?:give me|suggest) (?:some |five |5 )?(?:funny |creative )?(?:fantasy )?(?:league|team) names[.!?]?$/.test(q)) return 'writer'
  if (/^(?:(?:show|list|tell|give) (?:me )?(?:my|the|our)|what(?:'s| is| are) (?:the|my|our)|who (?:am i playing|do i play|is on my)|when (?:is|does)|how (?:do i|can i)|where (?:can i|do i)|recap|summari[sz]e|write (?:a|an)|draft (?:a|an)|cuándo|dónde|cómo puedo|resume)\b/.test(q) &&
      /\b(?:rules?|settings?|league|roster|standings|matchup|lineup|scores?|opponent|draft|waivers?|schedule|record|playoffs?|teams?|chat|recap|storyline|announcement|commissioner|team|players?|picks?|points|league health|liga|reglas|equipo|clasificación)\b/.test(q)) return 'standard'
  return 'premium'
}

export function canUseCompactWriter(input: string): boolean {
  return input.length > 0 && input.length <= 6500 && !/(?:https?:\/\/|\bBearer\s|\bhf_\w{12}|\bsk-\w{12}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|@everyone|@global)/i.test(input)
}
