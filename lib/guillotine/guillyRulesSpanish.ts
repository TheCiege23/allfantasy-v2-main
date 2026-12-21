/**
 * Spanish for the commissioner's Guilly rules page (components/league-settings/home/GuillotineRulesPage.tsx), keyed
 * by the English it replaces, like lib/guillotine/guillySpanish.ts. A label or help line that is not here still
 * shows in English: that is the case today for the help lines built with a week number or a count in them.
 *
 * Wording matches the Chop page: "eliminación" / "eliminado" for chop / chopped, "línea de corte" for the chop
 * line, "plantilla" for a roster. "Wipeout" and "FAAB" keep their names. No Spanish value says "waiver"
 * (owner ruling, __tests__/spanish-wording-rulings.test.tsx): the players are "agentes libres", the system is
 * "reclamos", a run is "procesamiento de reclamos".
 */
export const GUILLY_RULES_ES: Readonly<Record<string, string>> = {
  'Could not load the league rules.': 'No se pudieron cargar las reglas de la liga.',
  'Could not reach the server. Try again.': 'No se pudo conectar con el servidor. Inténtalo de nuevo.',
  'Loading Guilly rules…': 'Cargando las reglas Guilly…',
  'Could not save.': 'No se pudo guardar.',
  Upgrade: 'Mejorar plan',
  Presets: 'Ajustes predefinidos',
  'Your rules already match this preset.': 'Tus reglas ya coinciden con este ajuste.',
  'Nothing is saved until you press Save.': 'No se guarda nada hasta que pulses Guardar.',
  'When rosters are wiped': 'Cuándo se borran las plantillas',
  'When teams get chopped': 'Cuándo se eliminan equipos',
  'The weeks it runs, and what decides who loses their players.': 'Las semanas en que corre y qué decide quién pierde a sus jugadores.',
  'The weeks the chop runs, and how many teams go each time.': 'Las semanas en que corre la eliminación y cuántos equipos caen cada vez.',
  'First chop week': 'Primera semana de eliminación',
  'Fixed for this season: the first chop has happened.': 'Fijo esta temporada: la primera eliminación ya ocurrió.',
  'No team is wiped before this week.': 'Ningún equipo pierde su plantilla antes de esta semana.',
  'No team is chopped before this week.': 'Ningún equipo es eliminado antes de esta semana.',
  'Last chop week': 'Última semana de eliminación',
  'The season has to finish by this week.': 'La temporada debe terminar en esta semana como máximo.',
  Format: 'Formato',
  'Fixed for this season: the first chop period has run.': 'Fijo esta temporada: el primer periodo de eliminación ya corrió.',
  'Wipeout: nobody leaves. Each period the lowest teams lose every player to waivers and rebuild from the pool — one team the first period, two the next, and so on. Waivers run every day. Most points over the season wins.':
    'Wipeout: nadie se va. Cada periodo los equipos más bajos pierden a todos sus jugadores, que pasan a agentes libres, y se rearman desde la bolsa: un equipo el primer periodo, dos el siguiente, y así. Los reclamos se procesan cada día. Gana quien sume más puntos en la temporada.',
  'Chop: the lowest team each period is out of the league and its players go to waivers. Last team standing wins.':
    'Chop: el equipo más bajo de cada periodo queda fuera de la liga y sus jugadores pasan a agentes libres. Gana el último equipo en pie.',
  'Elimination period': 'Periodo de eliminación',
  'One wipe at the end of every week.': 'Un borrado al final de cada semana.',
  'One chop at the end of every week.': 'Una eliminación al final de cada semana.',
  'One week': 'Una semana',
  'Two weeks': 'Dos semanas',
  'Three weeks': 'Tres semanas',
  'Four weeks': 'Cuatro semanas',
  'Bye day after each chop': 'Día de descanso tras cada eliminación',
  'Chops decided by': 'La eliminación se decide por',
  'Fantasy points: the lowest score is chopped.': 'Puntos de fantasy: la puntuación más baja queda eliminada.',
  'Fantasy points': 'Puntos de fantasy',
  'Roto (categories)': 'Roto (categorías)',
  'Change it later in the season': 'Cambiarlo más adelante en la temporada',
  'For example: one team a week, then two a week from week 10.': 'Por ejemplo: un equipo por semana y, desde la semana 10, dos por semana.',
  'When only a few teams are left': 'Cuando quedan pocos equipos',
  'For example: two a week until 8 teams are left, then one a week; or no more chops once 3 are left. Beats a change set by week; a special week still beats both.':
    'Por ejemplo: dos por semana hasta que queden 8 equipos y luego uno por semana; o ninguna eliminación más cuando queden 3. Tiene prioridad sobre un cambio por semana; una semana especial tiene prioridad sobre ambos.',
  'No chop': 'Sin eliminación',
  'Special weeks': 'Semanas especiales',
  'Weeks when nobody loses their players. The count keeps growing, so the next wipe is as big as it would have been.':
    'Semanas en que nadie pierde a sus jugadores. La cuenta sigue creciendo, así que el siguiente borrado es tan grande como habría sido.',
  'A week with no chop, or a double chop. A special week wins over everything above.':
    'Una semana sin eliminación o con eliminación doble. Una semana especial tiene prioridad sobre todo lo anterior.',
  'No week in that range matches.': 'Ninguna semana de ese rango coincide.',
  'Nobody is wiped': 'Nadie pierde su plantilla',
  'NFL bye weeks': 'Semanas de descanso de la NFL',
  'Chaos week': 'Semana del caos',
  'Rivalry week, a bowl or tournament week: pick one week to pause the chop or chop two teams. It is saved as a special week above.':
    'Semana de rivalidad, de bowl o de torneo: elige una semana para pausar la eliminación o eliminar a dos equipos. Se guarda arriba como semana especial.',
  'Pause: no chop': 'Pausa: sin eliminación',
  'Double chop': 'Eliminación doble',
  'Your season, week by week': 'Tu temporada, semana a semana',
  'The last team standing': 'El último equipo en pie',
  'After a wipe': 'Tras un borrado',
  'After a chop': 'Tras una eliminación',
  'When wiped players can be picked up': 'Cuándo se puede fichar a los jugadores liberados',
  'When chopped players can be picked up': 'Cuándo se puede fichar a los jugadores eliminados',
  Trades: 'Intercambios',
  'No trades. Teams build through waivers and the wiped rosters.': 'Sin intercambios. Los equipos se arman con agentes libres y las plantillas borradas.',
  'No trades. Teams build through waivers and the chopped rosters.': 'Sin intercambios. Los equipos se arman con agentes libres y las plantillas eliminadas.',
  'Teams still alive can trade. A chopped team never can.': 'Los equipos vivos pueden intercambiar. Un equipo eliminado, nunca.',
  Off: 'Desactivado',
  Never: 'Nunca',
  'Redemption: re-entry draft': 'Redención: draft de reingreso',
  'Off. A chopped team stays chopped. On: chopped teams get a second chance through a re-entry draft of free agents.':
    'Desactivado: un equipo eliminado sigue eliminado. Activado: los equipos eliminados tienen una segunda oportunidad con un draft de reingreso de agentes libres.',
  'Its last week': 'Su última semana',
  'No week comes after the first chop, so nobody could come back. Turn Redemption off, or move the first chop week earlier.':
    'No hay ninguna semana después de la primera eliminación, así que nadie podría volver. Desactiva Redención o adelanta la primera semana de eliminación.',
  'Chop-night auction': 'Subasta de la noche de eliminación',
  'Right after the chop': 'Justo después de la eliminación',
  'Skip waivers late in the season': 'Saltar los reclamos al final de la temporada',
  'Wiped players always go to the waiver run.': 'Los jugadores liberados siempre pasan por el procesamiento de reclamos.',
  'Every chop goes to the waiver run.': 'Cada eliminación pasa por el procesamiento de reclamos.',
  "A chopped team's unspent FAAB": 'El FAAB sin gastar de un equipo eliminado',
  'All of it': 'Todo',
  "Survivors' FAAB after a chop": 'El FAAB de los supervivientes tras una eliminación',
  "What every surviving team's FAAB becomes once a team is chopped, so the released players are worth bidding on. Cannot be on together with passing the chopped team's FAAB to survivors.":
    'En qué queda el FAAB de cada equipo superviviente cuando se elimina a un equipo, para que valga la pena pujar por los jugadores liberados. No puede activarse junto con el traspaso del FAAB del equipo eliminado a los supervivientes.',
  'Stays the same': 'Se queda igual',
  'Topped up by': 'Se aumenta en',
  'Resets to': 'Se reinicia a',
  'Amount in dollars': 'Cantidad en dólares',
  "Bonus FAAB for the week's top scorer": 'FAAB extra para el mejor de la semana',
  "After each chop, the surviving team with the week's highest score gets this much more FAAB. A tie splits it. Only matters if your league uses FAAB bidding.":
    'Tras cada eliminación, el equipo superviviente con la puntuación más alta de la semana recibe este FAAB extra. Un empate lo reparte. Solo importa si tu liga usa pujas con FAAB.',
  'No bonus': 'Sin extra',
  'Roster changes during the season': 'Cambios de plantilla durante la temporada',
  "Add or take away spots on a set week, or once only a few teams are left. AllFantasy changes every team's roster for you.":
    'Añade o quita puestos en una semana fija, o cuando queden pocos equipos. AllFantasy cambia la plantilla de cada equipo por ti.',
  'Scheduled changes': 'Cambios programados',
  'A new starting spot stays empty until its manager fills it. A spot that is taken away becomes a bench spot, and the player in it moves to the bench between weeks.':
    'Un puesto titular nuevo queda vacío hasta que su mánager lo ocupe. Un puesto que se quita pasa a ser de banquillo, y su jugador pasa al banquillo entre semanas.',
  'In week': 'En la semana',
  'When only this many are left': 'Cuando solo queden estos equipos',
  'The season is in its last week, so there is no later week to schedule a change for.':
    'La temporada está en su última semana, así que no queda ninguna semana para programar un cambio.',
  'Ties and fairness': 'Empates y juego limpio',
  'How a tie at the bottom is settled, and what protects a team.': 'Cómo se resuelve un empate en el fondo y qué protege a un equipo.',
  'Tiebreakers, in order': 'Desempates, en orden',
  'When the lowest scores tie, the first rule that separates them decides.': 'Cuando las puntuaciones más bajas empatan, decide la primera regla que las separa.',
  'Move up': 'Subir',
  'Move down': 'Bajar',
  'Wait for stat corrections': 'Esperar las correcciones de estadísticas',
  'Top-scorer immunity': 'Inmunidad del mejor de la semana',
  "A reward for the week's best team: it cannot be chopped the next week, so a big week buys a safe one. Skipped in a week it would leave too few teams to chop.":
    'Un premio para el mejor equipo de la semana: no puede ser eliminado la semana siguiente, así que una gran semana compra una segura. No se aplica en una semana en que dejaría muy pocos equipos para eliminar.',
  'How the season ends': 'Cómo termina la temporada',
  'Last team standing, or stop the chops early and play a final.': 'Último equipo en pie, o detén las eliminaciones antes y juega una final.',
  Endgame: 'Final de temporada',
  'Lineups and the Chop page': 'Alineaciones y la página Corte',
  'Best ball lineups': 'Alineaciones best ball',
  'Every team plays its best possible lineup each week.': 'Cada equipo juega su mejor alineación posible cada semana.',
  'Managers set their own lineups.': 'Los mánagers ponen sus propias alineaciones.',
  'Chimmy writes the weekly recap': 'Chimmy escribe el resumen semanal',
  'After every chop, Chimmy posts a story-style recap to league chat. Off = the standard recap.':
    'Tras cada eliminación, Chimmy publica en el chat de la liga un resumen en forma de historia. Desactivado = el resumen estándar.',
  'Included when the league owner has AF Pro or AF Commissioner. Without one, the standard recap posts after every chop.':
    'Incluido cuando el dueño de la liga tiene AF Pro o AF Commissioner. Sin ninguno, se publica el resumen estándar tras cada eliminación.',
  'Danger zone margin (points)': 'Margen de la zona de peligro (puntos)',
  'Teams within this many points of the chop line are shown in danger.': 'Los equipos a esta distancia en puntos de la línea de corte se muestran en peligro.',
  'Chop page list': 'Lista de la página Corte',
  '✓ Saved. These rules apply from the next chop.': '✓ Guardado. Estas reglas se aplican desde la próxima eliminación.',
  'Save Guilly rules': 'Guardar reglas Guilly',
  'Saving…': 'Guardando…',
}
