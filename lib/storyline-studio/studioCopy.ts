/**
 * English → Spanish for the Storyline Studio card. Its own block, so this feature's strings travel
 * with it. Spanish uses «reclamo» for waiver concepts, never «waiver».
 */
const ES: Record<string, string> = {
  'Review story': 'Revisar historia',
  '✓ Approved': '✓ Aprobada',
  'Approve': 'Aprobar',
  'Excluded · Undo': 'Excluida · Deshacer',
  'Exclude': 'Excluir',
  'Editorial desk': 'Mesa editorial',
  'Scheduled coverage': 'Cobertura programada',
  'Top story': 'Historia principal',
  'One per matchup + league lead': 'Una por duelo + titular',
  'Approved stories only': 'Solo aprobadas',
  'All except excluded': 'Todas salvo excluidas',
  'Review approves the original text. Use Post for your edits. Turning on a schedule sends posts under the commissioner’s name.': 'La aprobación usa el original. Publica las ediciones directamente. Los envíos programados llevan el nombre del comisionado.',
  'Paused this week': 'En pausa esta semana',
  'Season approval expired': 'Aprobación vencida',
  'Schedule on': 'Envío activado',
  'Manual posting only': 'Solo publicación manual',
  'Remove season limit and require review': 'Quitar límite de temporada y revisar',
  'Resume this week': 'Reanudar esta semana',
  'Skip this week': 'Omitir esta semana',
  'Approve this batch': 'Aprobar lote',
  'Return to review': 'Volver a revisión',
  'Approve all for ': 'Aprobar todo para ',
  'Week theme': 'Tema semanal',
  'Rivalry Week': 'Semana de rivalidad',
  'Save theme': 'Guardar tema',
  'Tag participating managers': 'Mencionar participantes',
  '@everyone on offseason trades': '@everyone en intercambios de pretemporada',
  'Every significant offseason move, including immediate native trades (otherwise one daily)': 'Cada movimiento importante (por defecto uno al día)',
  'Scheduled Chimmy voice': 'Voz programada de Chimmy',
  'Original': 'Original',
  'Uses the league’s writing allowance, then falls back to the original.': 'Usa la cuota de la liga y luego el original.',
  'Post the selected coverage to AllFantasy chat at the scheduled time.': 'Publicar la cobertura seleccionada en el chat de AllFantasy a la hora programada.',
  'Weekly rivalries and offseason moves, ready to share in your league chat.': 'Rivalidades semanales y movimientos de temporada baja, listos para compartir en el chat de tu liga.',
  'Stories from your league’s results, roster moves, and player news.': 'Historias de los resultados de tu liga, movimientos de plantilla y noticias de jugadores.',
  'Posting settings': 'Ajustes de publicación',
  'During the season, the top weekly story goes into league chat at the time you choose.': 'Durante la temporada, la mejor historia semanal se publica en el chat a la hora que elijas.',
  'Offseason storylines': 'Historias de temporada baja',
  'Weekly storylines': 'Historias semanales',
  'Copy offseason stories': 'Copiar historias de temporada baja',
  'No recent stories from the league data yet.': 'Todavía no hay historias recientes en los datos de la liga.',
  'Storyline Studio': 'Estudio de historias',
  'Fact-based trash talk for this week’s matchups, built from your league’s own results. Every number comes from your league’s data.':
    'Picante con datos para los partidos de esta semana, hecho con los resultados de tu liga. Cada número sale de los datos de tu liga.',
  'Storyline Studio is part of AF Commissioner.': 'El Estudio de historias es parte de AF Commissioner.',
  'Weekly rivalry records, revenge games, draft steals and more — ready to post or copy into your league chat.':
    'Rivalidades, partidos de venganza, robos del draft y más, listos para publicar o copiar en el chat de tu liga.',
  'Get AF Commissioner': 'Obtener AF Commissioner',
  'Loading storylines…': 'Cargando historias…',
  'Could not load storylines.': 'No se pudieron cargar las historias.',
  'No head-to-head games this week, and nothing league-wide to say yet.':
    'No hay partidos cara a cara esta semana y todavía no hay nada que contar de la liga.',
  'No storyline for this matchup yet — there is no history between these teams in the data.':
    'Aún no hay historia para este partido: no hay historial entre estos equipos en los datos.',
  'League-wide': 'Toda la liga',
  Week: 'Semana',
  Copy: 'Copiar',
  'Copy the whole week': 'Copiar toda la semana',
  'Every storyline below as plain text, ready to paste into a league chat on any platform.':
    'Todas las historias de abajo en texto simple, listas para pegar en el chat de una liga en cualquier plataforma.',
  storylines: 'historias',
  Copied: 'Copiado',
  'Post to league chat': 'Publicar en el chat de la liga',
  Posted: 'Publicado',
  'Add poll': 'Agregar encuesta',
  'Poll added': 'Encuesta agregada',
  Tone: 'Tono',
  Template: 'Plantilla',
  Announcer: 'Narrador',
  'Trash talk': 'Picante',
  Neutral: 'Neutral',
  'Rewriting…': 'Reescribiendo…',
  'Chimmy rewrite did not hold to the facts, so the template is shown instead.':
    'La reescritura con Chimmy no se ajustó a los datos, así que se muestra la plantilla.',
  'Post significant offseason moves automatically': 'Publicar movimientos importantes de temporada baja automáticamente',
  'Read publisher source': 'Leer la fuente original',
  'Auto-post storylines': 'Publicar historias automáticamente',
  'Once a week, the top storyline goes into the league chat at the time you choose.':
    'Una vez por semana, la mejor historia se publica en el chat de la liga a la hora que elijas.',
  'Auto-post is available in AllFantasy leagues. For leagues on Sleeper/ESPN/etc., copy and paste the storyline into your league chat.':
    'La publicación automática está disponible en ligas de AllFantasy. Para ligas en Sleeper/ESPN/etc., copia y pega la historia en el chat de tu liga.',
  'The top weekly story posts to this league’s AllFantasy chat at the time you choose.':
    'La mejor historia semanal se publica en el chat de AllFantasy de esta liga a la hora que elijas.',
  'Post to AllFantasy chat': 'Publicar en el chat de AllFantasy',
  'Include a prediction poll': 'Incluir una encuesta de predicción',
  Day: 'Día',
  Time: 'Hora',
  'Saved.': 'Guardado.',
  'Could not save.': 'No se pudo guardar.',
  'Could not post.': 'No se pudo publicar.',
  'Edit before posting': 'Edita antes de publicar',
  'Sources:': 'Fuentes:',
  'Last auto-post:': 'Última publicación automática:',
}

export function studioCopy(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  return ES[english] ?? english
}

export const WEEKDAY_NAMES: Record<'en' | 'es', string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  es: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
}
