import type { ToolConfig, ToolSlug } from '@/lib/seo-landing/config'
import { canMoveToAllFantasy } from '@/lib/league/platformMovePolicy'
import { availableImportPlatformsPhrase } from '@/lib/league-import/provider-ui-config'
import { platformsPhraseText } from '@/lib/core-app/shellCopy'

/** The parts of a tool's intro page that are written per tool. */
type ToolText = Pick<ToolConfig, 'title' | 'description' | 'headline' | 'benefitSummary' | 'examples' | 'faqs'>

/**
 * Every tool's intro page (/tools/<slug>) in Spanish. The English is `TOOL_CONFIG` itself, which search
 * engines read. A `Record`, not a `Partial`: a new tool does not compile until it has its Spanish.
 */
export const TOOL_TEXT_ES: Record<ToolSlug, ToolText> = {
  'trade-analyzer': {
    title: 'Analizador de intercambios de fantasy: calificaciones con Chimmy | AllFantasy',
    description:
      'El analizador de intercambios de AllFantasy califica intercambios de fútbol americano, baloncesto, béisbol y más, con contexto de tu liga y sugerencias de contraoferta.',
    headline: 'Analizador de intercambios',
    benefitSummary:
      'Mira la nota de cada intercambio, cómo cambia tu alineación y cuánto vale cada jugador frente a su reemplazo. Deja de discutir en el chat: enseña las pruebas.',
    examples: [
      'Evalúa intercambios de redraft y dynasty con el contexto de tu liga',
      'Mira la nota y la explicación de Chimmy para los dos lados',
      'Recibe ideas de contraoferta para sacar más valor',
    ],
    faqs: [
      {
        q: '¿Qué deportes incluye el analizador?',
        a: 'NFL, NBA, MLB, NHL, baloncesto y fútbol americano de la NCAA, y fútbol. En formatos redraft y dynasty.',
      },
      {
        q: '¿Cómo califica Chimmy los intercambios?',
        a: 'La nota tiene en cuenta el efecto en tu alineación, el valor frente al reemplazo y los ajustes de tu liga. Recibes una nota y una explicación para los dos lados.',
      },
      {
        q: '¿Tengo que conectar mi liga?',
        a: 'Puedes usar el analizador solo o con una liga conectada, que le da mejor contexto.',
      },
    ],
  },
  'trade-finder': {
    title: 'Buscador de intercambios: encuentra opciones en toda tu liga | AllFantasy',
    description:
      'Chimmy revisa tu liga sincronizada de Sleeper para encontrar los mejores intercambios posibles según tu plantilla, tu objetivo, el otro equipo y el mercado.',
    headline: 'Buscador de intercambios',
    benefitSummary:
      'Revisa toda tu liga en busca de intercambios realistas, equipos que encajan y paquetes listos para analizar, sin mirar cada plantilla a mano.',
    examples: [
      'Busca en toda la liga intercambios para ganar ya, reconstruir o mantener el equilibrio',
      'Encuentra con quién te conviene negociar antes de analizar un paquete',
      'Filtra por posición, selecciones de draft, equilibrio y encaje con tu plantilla',
    ],
  },
  'mock-draft-simulator': {
    title: 'Simulador de mock drafts: fútbol americano y más | AllFantasy',
    description:
      'Una sala de mock draft completa que se ve y se siente como un draft en vivo. Importa tu liga de Sleeper con sus mánagers y turnos reales, o crea un mock abierto a tu medida en cualquiera de los deportes disponibles.',
    headline: 'Simulador de mock drafts',
    benefitSummary:
      'Importa una liga real de Sleeper o crea tu propia sala, y draftea contra equipos de Chimmy que siguen el ADP, las necesidades de su plantilla y tu puntuación. Al final puedes compartir el tablero.',
    examples: [
      'Importa los mánagers, los avatares y el orden de draft reales de Sleeper cuando estén disponibles',
      'Haz mocks abiertos con el número de equipos, las rondas, el ritmo y la puntuación que quieras',
      'Guarda el resumen del draft terminado y compártelo con tu liga',
    ],
  },
  'waiver-wire-advisor': {
    title: 'Asesor de agentes libres: a quién fichar y a quién alinear | AllFantasy',
    description:
      'El asesor de agentes libres de AllFantasy te recomienda fichajes y te ayuda con la alineación según los ajustes y la puntuación de tu liga.',
    headline: 'Asesor de agentes libres',
    benefitSummary:
      'Recibe consejos de fichajes y de alineación pensados para tu liga. Chimmy tiene en cuenta la puntuación, lo que le falta a tu plantilla y quién está disponible.',
    examples: [
      'Recomendaciones de fichajes de agentes libres y de reclamos',
      'Sugerencias para mejorar tu alineación',
      'Consejos que tienen en cuenta tu liga',
    ],
  },
  'manager-compare': {
    title: 'Comparar mánagers: dos mánagers de fantasy frente a frente | AllFantasy',
    description:
      'Compara a dos mánagers de fantasy frente a frente: récord, % de victorias, campeonatos y estilo de juego en redraft, dynasty y formatos especiales. Incluye su estilo de intercambios y su ADN de mánager.',
    headline: 'Comparar mánagers',
    benefitSummary:
      'Pon a dos mánagers de Sleeper lado a lado: calificaciones y veredicto de Chimmy, su ADN, su estilo de intercambios y cómo juegan en las ligas que comparten.',
    examples: [
      'Compara las calificaciones de dos mánagers en redraft, dynasty y formatos especiales',
      'Mira en un solo lugar su estilo de intercambios, su ADN y cómo juegan en las ligas que comparten',
      'Crea un enlace con la comparación para el debate en el chat de la liga',
    ],
    faqs: [
      {
        q: '¿Qué mide la comparación?',
        a: 'Compara el historial de cada mánager en Sleeper, sus calificaciones por formato, su % de victorias, sus campeonatos y su forma de jugar.',
      },
      {
        q: '¿Incluye el análisis de Chimmy?',
        a: 'Sí. Chimmy da el veredicto, califica a los dos mánagers y explica el resultado.',
      },
      {
        q: '¿Puedo compartir una comparación?',
        a: 'Sí. Con los resultados cargados, puedes copiar un enlace que ya lleva los dos nombres de usuario.',
      },
    ],
  },
  'social-pulse': {
    title: 'Social Pulse: qué se dice ahora de cada jugador | AllFantasy',
    description:
      'Lo que se dice ahora mismo de jugadores y equipos en X y en la web. Entérate de lo que piensa el mercado antes de que se mueva.',
    headline: 'Social Pulse',
    benefitSummary:
      'Sigue en vivo lo que se dice en el mundo del fantasy, con qué confianza, qué efecto puede tener y cómo se conecta un jugador con otro, antes de que el mercado reaccione.',
    examples: [
      'Busca lo que se dice de un jugador, un equipo o un entrenador en X y en la web',
      'Detecta señales de compra barata, de venta cara, de lesión y de euforia, con su confianza y su fecha',
      'Manda los nombres que encuentres directo al analizador de intercambios',
    ],
    faqs: [
      {
        q: '¿Qué deportes incluye hoy Social Pulse?',
        a: 'Hoy cubre la NFL y la NBA, con búsquedas en X y en la web dentro de AllFantasy.',
      },
      {
        q: '¿Usa datos en vivo?',
        a: 'Sí. Social Pulse busca en vivo en X y en la web, y resume lo que se ha dicho en los últimos siete días.',
      },
      {
        q: '¿Puedo pasar de Social Pulse a otra herramienta?',
        a: 'Sí. Después de una búsqueda puedes mandar esos nombres al analizador de intercambios para seguir estudiando un posible acuerdo.',
      },
    ],
  },
  'career-share': {
    title: 'Comparte tu trayectoria: textos de fantasy con Chimmy y recompensas | AllFantasy',
    description:
      'Crea con Chimmy textos para redes sobre tu nivel, tus intercambios, tu puesto en la liga, tus jugadores y tus fichajes de agentes libres. Carga tu informe dynasty, edita el texto y gana tokens por compartir.',
    headline: 'Comparte tu trayectoria',
    benefitSummary:
      'Convierte tus momentos de fantasy en textos listos para publicar: los escribe Chimmy, puedes sumar tu informe dynasty, se adaptan a cada red y compartir tiene recompensa cada día.',
    examples: [
      'Crea una publicación para presumir de tu nivel y tu XP en AllFantasy',
      'Genera textos para debatir intercambios, contar cómo vas en la liga, opinar de un jugador o celebrar un fichaje de agentes libres',
      'Copia o comparte un texto y gana un token al día dentro de AllFantasy',
    ],
    faqs: [
      {
        q: '¿Qué puedo crear aquí?',
        a: 'Hay cinco tipos de publicación: tu nivel, debate de un intercambio, puesto en la liga, valor de un jugador y fichaje de agentes libres.',
      },
      {
        q: '¿Tengo que cargar antes el informe dynasty?',
        a: 'No. El informe dynasty es opcional y se carga aparte, así que puedes crear un texto enseguida sin esperarlo.',
      },
      {
        q: '¿Cómo funcionan los tokens de recompensa?',
        a: 'Al copiar o compartir un texto queda registrada la recompensa del día, que puede darte un token diario.',
      },
    ],
  },
  'season-strategy': {
    title: 'Estrategia de temporada: el plan de Chimmy para tu equipo | AllFantasy',
    description:
      'Tu gerente general para toda la temporada. Analiza un equipo de Sleeper en una liga concreta y recibe un plan completo: cuándo puedes ganar, dónde flojea tu plantilla, a quién buscar en un intercambio, qué agentes libres importan, tu calendario y tus rivales.',
    headline: 'Estrategia de temporada',
    benefitSummary:
      'Un solo plan pensado para tu liga, en lugar de consejos sueltos. Valora tu plantilla, revisa a los demás equipos y marca los próximos pasos que de verdad encajan con tu rumbo.',
    examples: [
      'Descubre si tu plantilla es contendiente, está cerca, en reconstrucción o en transición, según tu liga real',
      'Encuentra objetivos de intercambio, jugadores para vender, agentes libres para guardar y semanas difíciles',
      'Conoce las costumbres de tus rivales y sigue un plan semana a semana',
    ],
    faqs: [
      {
        q: '¿Qué analiza?',
        a: 'Revisa la liga de Sleeper que elijas, valora tu plantilla, mira a los demás equipos y te da un plan para toda la temporada: intercambios, reclamos, selecciones de draft y enfrentamientos.',
      },
      {
        q: '¿Tengo que elegir antes una liga?',
        a: 'Sí. El plan se hace con tu plantilla exacta, los ajustes de tu liga y tus rivales.',
      },
      {
        q: '¿Son solo consejos de intercambios?',
        a: 'No. Los intercambios son una parte. También verás cuándo puedes ganar, un plan de reclamos, notas del calendario, consejos sobre tus selecciones de draft y cómo juegan tus rivales.',
      },
    ],
  },
  'ai-draft-assistant': {
    title: 'Asistente de draft con Chimmy: ayuda en tu draft de fantasy | AllFantasy',
    description:
      'El asistente de draft de AllFantasy te ayuda a draftear mejor con clasificaciones al momento, consejos de estrategia y Chimmy a tu lado durante el draft.',
    headline: 'Asistente de draft con Chimmy',
    benefitSummary:
      'Draftea con la ayuda de Chimmy: clasificaciones, estrategia y respuestas a tus preguntas en el momento.',
    examples: [
      'Clasificaciones y sugerencias al momento durante el draft',
      'Chimmy responde tus preguntas del draft',
      'Sirve para drafts snake y de subasta',
    ],
  },
  'simulation-lab': {
    title: 'Laboratorio de simulación: temporada, playoffs y dynasty | AllFantasy',
    description:
      'El laboratorio de simulación de AllFantasy: prueba escenarios de temporada y de playoffs, proyecta enfrentamientos y explora simulaciones dynasty.',
    headline: 'Laboratorio de simulación',
    benefitSummary:
      'Simula temporadas, playoffs y enfrentamientos. Usa escenarios basados en datos para redraft y dynasty.',
    examples: [
      'Simulaciones de temporada y de playoffs',
      'Proyecciones de enfrentamientos y de puntos',
      'Escenarios dynasty',
    ],
  },
  'bracket-challenge': {
    title: 'NCAA Bracket Challenge: grupos y análisis de Chimmy | AllFantasy',
    description:
      'El bracket challenge de la NCAA en AllFantasy: crea grupos, invita a tus amigos, llena tu bracket y pon a prueba tus elecciones con Chimmy. Compite en concursos públicos y privados.',
    headline: 'NCAA Bracket Challenge',
    benefitSummary:
      'Crea grupos de brackets, sigue la clasificación y recibe el análisis de Chimmy. March Madness con tus amigos y con mejores decisiones.',
    examples: [
      'Crea grupos de brackets y únete a otros',
      'Chimmy revisa y simula tu bracket',
      'Clasificación y tabla de líderes en vivo',
    ],
  },
  'power-rankings': {
    title: 'Power Rankings de fantasy: la clasificación de tu liga | AllFantasy',
    description:
      'Los Power Rankings de AllFantasy: mira cómo está tu equipo frente al resto en cada una de tus ligas, en varios deportes.',
    headline: 'Power Rankings',
    benefitSummary:
      'Mira la clasificación de fuerza en todas tus ligas. Compara equipos y sigue cómo cambian durante la temporada.',
    examples: [
      'Clasificación de fuerza dentro de tu liga y entre ligas',
      'Para un solo deporte o para varios',
      'Sigue cómo cambia la clasificación con el tiempo',
    ],
  },
  'legacy-dynasty': {
    title: 'Herramientas Legacy y Dynasty de fantasy | AllFantasy',
    description:
      'AllFantasy Legacy: historial dynasty, momentos de salón de la fama, puntuación de legado, reputación y herramientas clásicas para ligas que duran años.',
    headline: 'Legacy y Dynasty',
    benefitSummary:
      'Sigue tu historial dynasty, tus rivalidades, tus momentos de salón de la fama y tu legado. Historial completo de la liga y herramientas al estilo comisionado.',
    examples: [
      'Historial dynasty y puntuación de legado',
      'Momentos de salón de la fama y reputación',
      'Analizador de intercambios, consejos de agentes libres y chat con Chimmy',
    ],
  },
  'league-transfer': {
    title: 'Transferir tu liga a AllFantasy | AllFantasy',
    description: `Trae tu liga de ${platformsPhraseText(availableImportPlatformsPhrase('or', canMoveToAllFantasy), 'es')} a AllFantasy con los nombres de los mánagers, los ajustes y las plantillas, además del historial de drafts, los playoffs y los intercambios cuando la plataforma los ofrece.`,
    headline: 'Transferir liga',
    benefitSummary:
      'Si eres comisionado, puedes traer tu liga a AllFantasy con sus ajustes, sus mánagers, sus plantillas y su historia.',
    examples: [
      'Trae una liga completa de Sleeper a AllFantasy',
      'Revisa los mánagers, el formato y las posiciones de la plantilla antes de importar',
      'Reúne el historial de drafts, los brackets de playoffs y los intercambios en un solo lugar para el comisionado',
    ],
  },
}
