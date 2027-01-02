/**
 * Commissioner sentences in the reader's language, looked up by their English.
 *
 * Two kinds of text live here because both are written in English outside the component that shows them, or are shared
 * by several screens: what the server sends the Commissioner Hub's tools (refusals, group names, rule names, cut
 * warnings), and the words of the format tools those open — the tournament cut, Zombie season renewal and the Sleeper
 * rookie order. English is never looked up, so it cannot change here. Anything unknown comes back as it was sent.
 *
 * `__tests__/commissioner-hub/spanish-panels.test.tsx` renders every one of those screens in Spanish and fails on
 * English left behind.
 */
import { hubText } from '@/lib/league-settings-hub/hubI18n'

type Pattern = readonly [RegExp, (m: RegExpExecArray, word: (english: string) => string) => string]
type Words = { exact: Record<string, string>; patterns: readonly Pattern[] }

const n1 = (n: string, one: string, many: string) => `${n} ${n === '1' ? one : many}`

const SCOPES_ES: Record<string, string> = {
  scoring: 'puntuación',
  rosters: 'plantillas',
  trades: 'intercambios',
  money: 'dinero',
  chat: 'chat',
  'league setup': 'configuración de la liga',
}

const WORDS: Record<string, Words | undefined> = {
  es: {
    exact: {
      // Commissioner Hub tools: refusals (app/api/leagues/[leagueId]/commissioner-operations/handler.ts and what it calls)
      'Enter valid inactivity days.': 'Escribe un número válido de días de inactividad.',
      'This team no longer needs follow-up.': 'Este equipo ya no necesita seguimiento.',
      'This connected task is no longer available.': 'Esta tarea conectada ya no está disponible.',
      'The scheduled return is no longer ready.': 'El regreso programado ya no está listo.',
      'This league action is no longer available.': 'Esta acción de la liga ya no está disponible.',
      'Choose a valid archive date range of up to one year.': 'Elige un rango de fechas válido de hasta un año.',
      'The archive has changed. Start from the selected dates again.': 'El archivo cambió. Empieza otra vez desde las fechas elegidas.',
      'Turn on Yahoo trade monitoring before reviewing imported history.': 'Activa la vigilancia de intercambios de Yahoo antes de revisar el historial importado.',
      'Save the shared workbook on both leagues and authorize the destination for publishing.': 'Guarda el libro compartido en las dos ligas y autoriza el destino para publicar.',
      'Turn on standings publication first.': 'Activa primero la publicación de la clasificación.',
      'Could not publish standings.': 'No se pudo publicar la clasificación.',
      'Enter a tab, first data row, and three or four distinct column letters.': 'Escribe una pestaña, la primera fila de datos y tres o cuatro letras de columna distintas.',
      'This vote is still open or already processed.': 'Esta votación sigue abierta o ya se procesó.',
      'This proposal is no longer eligible for recovery.': 'Ya no puedes hacerte cargo de esta propuesta.',
      'Unknown commissioner action.': 'Acción de comisionado desconocida.',
      'Scoring and chat permissions are required.': 'Necesitas permisos de puntuación y de chat.',
      'League not found.': 'No se encontró la liga.',
      'League not found': 'No se encontró la liga.',
      'This league already has a decision for this recommendation.': 'Esta liga ya tomó una decisión sobre esta recomendación.',
      'The recommendation has changed. Reload it and review the new results.': 'La recomendación cambió. Vuelve a cargarla y revisa los nuevos resultados.',
      'A poll requires at least two claimed managers.': 'Una encuesta necesita al menos dos mánagers con equipo.',
      'Enter a Google Sheets link or spreadsheet ID.': 'Escribe un enlace de Google Sheets o el ID de la hoja.',
      'The league owner manages the workbook connection.': 'El dueño de la liga gestiona la conexión con el libro.',
      'Save a workbook connection first.': 'Guarda primero una conexión con un libro.',
      'The workbook was saved. Ask your AllFantasy admin to authorize this workbook for reading.': 'El libro se guardó. Pide a tu administrador de AllFantasy que autorice su lectura.',
      'Could not read this workbook tab. Check its name, layout, and sharing permissions.': 'No se pudo leer esta pestaña del libro. Revisa su nombre, su formato y los permisos para compartir.',
      'The standings exceed the supported workbook size.': 'La clasificación supera el tamaño de libro permitido.',
      'The AllFantasy standings tab has insufficient grid space.': 'La pestaña de clasificación de AllFantasy no tiene espacio suficiente.',
      'The AllFantasy standings tab belongs to a different workspace.': 'La pestaña de clasificación de AllFantasy pertenece a otro espacio.',
      'The published standings did not match the readback.': 'La clasificación publicada no coincide con la que se leyó después.',
      'League permissions are required.': 'Necesitas permisos de la liga.',
      'This transition no longer has a linked roster.': 'Este cambio ya no tiene una plantilla vinculada.',
      'This prospect no longer has a verified Devy slot.': 'Este prospecto ya no tiene un puesto Devy verificado.',
      'The active roster must have space first.': 'Primero tiene que haber espacio en la plantilla activa.',
      'A verified pro player link and an unlocked roster move are required.': 'Hace falta un jugador profesional verificado y que los movimientos no estén bloqueados.',
      'The league must have an open bench slot first.': 'Primero tiene que haber un puesto libre en la banca.',
      'Only the commissioner can do this.': 'Solo el comisionado puede hacer esto.',
      'Only the head commissioner can do this.': 'Solo el comisionado principal puede hacer esto.',

      // Connected leagues: group names, tasks and Exile Island moves
      'Survivor and Exile Island': 'Survivor y la Isla del Exilio',
      'Tournament leagues': 'Ligas del torneo',
      'Zombie universe': 'Universo Zombie',
      'Commissioner network': 'Red de ligas',
      'Road to Glory workbook': 'Libro de Road to Glory',
      'Trade flag needs review': 'Alerta de intercambio por revisar',
      League: 'Liga',
      'Returned to the main island': 'Volvió a la isla principal',
      'Sent to Exile Island': 'Enviado a la Isla del Exilio',

      // Rules the scoring replay can propose
      'League median game': 'Partido contra la mediana de la liga',
      'TE reception bonus': 'Bono por recepción de TE',

      // Tournament cut
      'Could not work out the cut': 'No se pudo calcular el corte',
      'Could not run the advancement': 'No se pudo hacer el corte',
      'Run the cut': 'Hacer el corte',
      irreversible: 'irreversible',
      'Works out who advances, who is on the bubble and whose season ends, then records it. The standings screen above only shows where things stand — this is what makes it official.':
        'Calcula quién avanza, quién está en la burbuja y a quién se le acaba la temporada, y lo registra. La clasificación de arriba solo muestra cómo va todo: esto es lo que lo hace oficial.',
      'Working it out…': 'Calculando…',
      'Refresh the preview': 'Actualizar la vista previa',
      'Preview the cut': 'Ver el corte antes de hacerlo',
      In: 'Dentro',
      Out: 'Fuera',
      'Running…': 'Procesando…',
      'This round has already been advanced. Running it again re-stamps every status.': 'Esta ronda ya se cerró. Si lo haces otra vez, se vuelve a marcar el estado de todos.',
      'Sign in required': 'Tienes que iniciar sesión',
      'Tournament not found': 'No se encontró el torneo',
      'Invalid JSON body': 'La solicitud no es válida',
      'Confirm from a preview — this needs the signature it gave you.': 'Confirma desde una vista previa: hace falta la firma que te dio.',

      // Zombie season renewal
      'Zombie season renewal': 'Renovación de la temporada Zombie',
      'Zombie command · Season renewal': 'Comando Zombie · Renovación de temporada',
      'Your next outbreak starts here. Review the returning field, shape the leagues, and approve a fresh season.': 'Tu próximo brote empieza aquí. Revisa quién vuelve, organiza las ligas y aprueba una temporada nueva.',
      'Renewal progress': 'Progreso de la renovación',
      Plan: 'Planear',
      Review: 'Revisar',
      Create: 'Crear',
      'What carries forward and what resets': 'Qué se mantiene y qué se reinicia',
      'Available after the season and every weekly settlement finish. Review every manager’s next league before creating the season.': 'Disponible cuando terminen la temporada y todos los cierres semanales. Revisa la próxima liga de cada mánager antes de crear la temporada.',
      'Completed season preserved': 'La temporada terminada se conserva',
      'Results, roles, items and prizes stay in their original leagues.': 'Los resultados, roles, objetos y premios se quedan en sus ligas originales.',
      'A fresh field': 'Todo empieza de cero',
      'Empty rosters, fresh items and prizes. Drafts stay unstarted; Whisperers are selected after each draft.': 'Plantillas vacías, objetos y premios nuevos. Los drafts quedan sin empezar; los Susurradores se eligen después de cada draft.',
      'FAAB follows destination rules': 'El FAAB sigue las reglas de la liga de destino',
      'Each manager’s reset or carry-over budget appears in the preview.': 'La vista previa muestra si el presupuesto de cada mánager se reinicia o se mantiene.',
      'Commissioner stays in control': 'El comisionado sigue al mando',
      'Review placements before creation. The commissioner manages the new leagues.': 'Revisa las ubicaciones antes de crear. El comisionado gestiona las ligas nuevas.',
      'Preparing…': 'Preparando…',
      'Preview next season': 'Ver la próxima temporada',
      'Close placement editor': 'Cerrar el editor de ubicaciones',
      'Edit placements and capacity': 'Editar ubicaciones y plazas',
      'Review before creation': 'Revisa antes de crear',
      'Check every destination and budget. Open seats must be filled before a draft can start.': 'Revisa cada destino y presupuesto. Las plazas libres deben llenarse antes de empezar un draft.',
      'Carry over': 'Se mantiene',
      Reset: 'Se reinicia',
      'Same level': 'Mismo nivel',
      'Returning manager': 'Mánager que vuelve',
      Promoted: 'Ascendido',
      Relegated: 'Descendido',
      'I reviewed the placements and the fresh-season resets.': 'Revisé las ubicaciones y lo que se reinicia en la nueva temporada.',
      'Creating next season…': 'Creando la próxima temporada…',
      'Creation makes separate next-season leagues. It keeps the completed season’s history intact.': 'Se crean ligas aparte para la próxima temporada. El historial de la temporada terminada no cambia.',
      'Open a destination draft to prepare the next season.': 'Abre el draft de una liga de destino para preparar la próxima temporada.',
      'Could not prepare next season.': 'No se pudo preparar la próxima temporada.',
      'Request failed.': 'La solicitud falló.',
      Unauthorized: 'Tienes que iniciar sesión.',
      'Returning managers': 'Mánagers que vuelven',
      'Destination leagues': 'Ligas de destino',
      'Open seats': 'Plazas libres',
      'Placement review': 'Revisión de ubicaciones',
      'Unassigned managers': 'Mánagers sin ubicar',
      Required: 'Obligatoria',
      'seats assigned': 'plazas asignadas',
      'Could not load the season.': 'No se pudo cargar la temporada.',
      'This season is already renewed. Open its existing next-season drafts.': 'Esta temporada ya se renovó. Abre los drafts que ya existen para la próxima.',
      'Could not review the proposal.': 'No se pudo revisar la propuesta.',
      'Review draft saved. Restore it here after reopening; no leagues have been created.': 'Borrador guardado. Puedes recuperarlo aquí cuando vuelvas; no se ha creado ninguna liga.',
      'Preview updated. Review every destination and open seat before creating the season.': 'Vista previa actualizada. Revisa cada destino y cada plaza libre antes de crear la temporada.',
      'Loading completed-season placements…': 'Cargando las ubicaciones de la temporada terminada…',
      'Next-season placement and capacity plan': 'Plan de ubicaciones y plazas para la próxima temporada',
      'Set the field for the next outbreak. Give every returning manager one destination, then preview the complete plan before approval.': 'Prepara el próximo brote. Da un destino a cada mánager que vuelve y mira el plan completo antes de aprobarlo.',
      'Restore saved review draft': 'Recuperar el borrador guardado',
      '1. Build your destination leagues': '1. Organiza las ligas de destino',
      'Choose a tier, capacity and completed league to copy rules from.': 'Elige un nivel, las plazas y una liga terminada de la que copiar las reglas.',
      'Universe tier': 'Nivel del universo',
      'Next-season name': 'Nombre para la próxima temporada',
      Level: 'Nivel',
      Seats: 'Plazas',
      'Copy rules from': 'Copiar las reglas de',
      'Remove next-season league': 'Quitar esta liga de la próxima temporada',
      'Add next-season league': 'Añadir una liga para la próxima temporada',
      '2. Place every returning manager': '2. Ubica a cada mánager que vuelve',
      'Source leagues are shown below each name. Changes update the capacity cards above.': 'Debajo de cada nombre está su liga de origen. Los cambios actualizan las plazas de arriba.',
      'Find a returning manager': 'Buscar a un mánager que vuelve',
      'Took over after Week 9, so starts next season in Gamma': 'Tomó el equipo después de la semana 9, así que empieza la próxima temporada en Gamma',
      'Choose a destination': 'Elige un destino',
      'No returning managers match your search.': 'Ningún mánager que vuelve coincide con tu búsqueda.',
      'Previous managers': 'Mánagers anteriores',
      'Next managers': 'Mánagers siguientes',
      '3. Explain and preview your plan': '3. Explica tu plan y mira cómo queda',
      'Reason for these placements and capacity changes': 'Motivo de estas ubicaciones y cambios de plazas',
      '10–1,000 characters. Your reason stays with the audit record.': 'De 10 a 1,000 caracteres. Tu motivo queda en el registro.',
      'I approve replacing recorded movement if this proposal differs. Original allocations and my reason will be retained in the audit trail.': 'Apruebo reemplazar los movimientos registrados si esta propuesta es distinta. Las ubicaciones originales y mi motivo quedan en el registro.',
      'Reviewing…': 'Revisando…',
      'Preview this proposal': 'Ver esta propuesta',
      'Save review draft': 'Guardar borrador',
      'Edits invalidate the previous preview. Saving a review draft does not create a season. Review and create the season below after previewing.': 'Cada cambio anula la vista previa anterior. Guardar un borrador no crea una temporada. Después de la vista previa, revisa y crea la temporada abajo.',
      'The review proposal is too large.': 'La propuesta es demasiado grande.',
      'Choose a valid completed season.': 'Elige una temporada terminada válida.',
      'Review a fresh season preview first.': 'Revisa primero una vista previa nueva de la temporada.',
      'Only the universe commissioner can prepare or renew its season.': 'Solo el comisionado del universo puede preparar o renovar su temporada.',
      'Universe not found.': 'No se encontró el universo.',
      'Every league must finish its native and Zombie seasons before renewal.': 'Cada liga debe terminar su temporada normal y su temporada Zombie antes de renovar.',
      'Finish weekly settlements and resolve stat corrections first.': 'Termina primero los cierres semanales y resuelve las correcciones de estadísticas.',
      'Every current seat needs a distinct registered manager across this universe.': 'Cada plaza actual necesita un mánager registrado distinto en este universo.',
      'Results, rules, movement history or the proposal changed. Review a fresh preview.': 'Cambiaron los resultados, las reglas, los movimientos o la propuesta. Revisa una vista previa nueva.',
      'Every previous-season draft must be completed.': 'Todos los drafts de la temporada anterior deben estar completos.',
      'A newer season already exists. Open it before renewing again.': 'Ya existe una temporada más nueva. Ábrela antes de renovar otra vez.',
      'This season has already been renewed.': 'Esta temporada ya se renovó.',
      'Use Plan placements and capacity to review this manual universe.': 'Usa Editar ubicaciones y plazas para revisar este universo manual.',
      'Automatic movement cannot fill the configured levels evenly. Use Plan placements and capacity.': 'El movimiento automático no puede llenar los niveles por igual. Usa Editar ubicaciones y plazas.',
      'Owners who took over a team after Week 9 start next season in Gamma. Place them in a Gamma league.': 'Quienes tomaron un equipo después de la semana 9 empiezan la próxima temporada en Gamma. Ubícalos en una liga Gamma.',
      'A late owner\'s seat cannot be filled from the level below automatically. Use Plan placements and capacity.': 'La plaza de quien llegó tarde no se puede llenar sola desde el nivel inferior. Usa Editar ubicaciones y plazas.',
      'The proposal differs from recorded movement. Explicitly approve replacing that allocation; its original values will be retained in the audit trail.': 'La propuesta es distinta de los movimientos registrados. Aprueba de forma expresa el cambio; los valores originales quedan en el registro.',
      'Provide a complete proposal, supported team counts and a reason of 10–1,000 characters.': 'Da una propuesta completa, un número de equipos permitido y un motivo de 10 a 1,000 caracteres.',
      'Each destination needs a unique key, an existing level and a rule template from this universe.': 'Cada destino necesita una clave única, un nivel existente y unas reglas de este universo.',
      'A destination level exceeds its configured maximum number of leagues.': 'Un nivel de destino supera su máximo de ligas.',
      'Assign every returning manager exactly once to a destination league.': 'Ubica a cada mánager que vuelve en una sola liga de destino.',
      'A destination has more managers than seats. Resize it or move managers before previewing.': 'Un destino tiene más mánagers que plazas. Amplíalo o mueve mánagers antes de ver el plan.',
      'Only the league owner can renew its season.': 'Solo el dueño de la liga puede renovar su temporada.',
      'Zombie league not found.': 'No se encontró la liga Zombie.',
      'Renew this linked league from its universe controls.': 'Renueva esta liga vinculada desde los controles de su universo.',
      'Choose this league’s saved season before preparing the next one.': 'Elige la temporada guardada de esta liga antes de preparar la próxima.',
      'This league must finish its native and Zombie seasons before renewal.': 'Esta liga debe terminar su temporada normal y su temporada Zombie antes de renovar.',
      'Finish all weekly settlements and resolve stat corrections before renewal.': 'Termina todos los cierres semanales y resuelve las correcciones de estadísticas antes de renovar.',
      'The movement rules do not leave exactly enough managers for each level. Review tier capacities and movement counts.': 'Las reglas de movimiento no dejan el número exacto de mánagers en cada nivel. Revisa las plazas y los movimientos de cada nivel.',
      'Every seat needs a distinct registered manager across this universe before renewal.': 'Cada plaza necesita un mánager registrado distinto en este universo antes de renovar.',
      'The season changed after your preview. Review a fresh preview before creating next season.': 'La temporada cambió después de tu vista previa. Revisa una nueva antes de crear la próxima temporada.',
      'This universe already has a newer season. Open that season before renewing again.': 'Este universo ya tiene una temporada más nueva. Ábrela antes de renovar otra vez.',
      'This universe uses manual movement. Review its movement policy before automatic renewal.': 'Este universo usa movimiento manual. Revisa su política antes de la renovación automática.',
      'Recorded movement differs from current results. Resolve movement history before renewal.': 'Los movimientos registrados no coinciden con los resultados actuales. Resuélvelo antes de renovar.',

      // Sleeper rookie order: sharing card
      'Share final order in Sleeper': 'Compartir el orden final en Sleeper',
      'Announcement copied. Open Sleeper and paste it in league chat.': 'Anuncio copiado. Abre Sleeper y pégalo en el chat de la liga.',
      'Select and copy the announcement below.': 'Selecciona y copia el anuncio de abajo.',
      'Image copied. Paste it in Sleeper chat.': 'Imagen copiada. Pégala en el chat de Sleeper.',
      'PNG ready to attach in Sleeper.': 'PNG listo para adjuntar en Sleeper.',
      'Use the announcement text if this device cannot save the image.': 'Usa el texto del anuncio si este dispositivo no puede guardar la imagen.',
      'Image copy unavailable. Save the PNG to attach it.': 'No se puede copiar la imagen. Guarda el PNG para adjuntarlo.',
      'Marked as shared. Reminders stopped.': 'Marcado como compartido. Ya no habrá recordatorios.',
      'Sharing confirmation removed.': 'Se quitó la confirmación.',
      'Could not save this change. Refresh the order and try again.': 'No se pudo guardar este cambio. Actualiza el orden e inténtalo de nuevo.',
      '✓ Shared': '✓ Compartido',
      'Ready to share': 'Listo para compartir',
      'Share in Sleeper': 'Compartir en Sleeper',
      'Copy the announcement or image, then paste it into league chat. Opening Sleeper won’t post it.': 'Copia el anuncio o la imagen y pégalo en el chat de la liga. Abrir Sleeper no lo publica.',
      'Copy announcement': 'Copiar anuncio',
      'Copy image': 'Copiar imagen',
      'Open Sleeper ↗': 'Abrir Sleeper ↗',
      'Save PNG': 'Guardar PNG',
      'Final announcement': 'Anuncio final',
      'Hide preview': 'Ocultar la vista previa',
      'Preview announcement and image': 'Ver el anuncio y la imagen',
      'Final draft order and traded picks': 'Orden final del draft y selecciones intercambiadas',
      'Sharing confirmed. Reminders are off.': 'Ya lo compartiste. Los recordatorios están apagados.',
      'After posting, mark as shared to stop daily in-app reminders.': 'Cuando lo publiques, márcalo como compartido para dejar de recibir recordatorios diarios en la app.',
      'Sharing reminders are off in league settings.': 'Los recordatorios para compartir están apagados en los ajustes de la liga.',
      'Saving…': 'Guardando…',
      'Undo confirmation': 'Deshacer la confirmación',
      'Mark as shared': 'Marcar como compartido',

      // Sleeper rookie order: the board
      'Preparing image…': 'Preparando la imagen…',
      'Image copied. Paste in Sleeper chat or use Save PNG to attach it.': 'Imagen copiada. Pégala en el chat de Sleeper o usa Guardar PNG para adjuntarla.',
      'PNG ready to attach in Sleeper chat.': 'PNG listo para adjuntar en el chat de Sleeper.',
      'Could not copy the image. Use Save PNG to attach it.': 'No se pudo copiar la imagen. Usa Guardar PNG para adjuntarla.',
      'Could not save the image. Please try again.': 'No se pudo guardar la imagen. Inténtalo de nuevo.',
      'Copy report image': 'Copiar imagen del informe',
      'Save report PNG': 'Guardar informe en PNG',
      'Franchise performance review': 'Informe de rendimiento del equipo',
      Season: 'Temporada',
      Change: 'Cambio',
      None: 'Ninguna',
      Unavailable: 'No disponible',
      '* Projected slot. Efficiency is points scored divided by Max PF. Changes use percentage points (pp).': '* Puesto proyectado. La eficiencia son los puntos anotados divididos entre el Max PF. Los cambios usan puntos porcentuales (pp).',
      'COMMISH HUB': 'CENTRO DEL COMISIONADO',
      'Championship pending': 'Falta la final',
      'Draft order in progress': 'Orden del draft en curso',
      'Select a team for its report.': 'Elige un equipo para ver su informe.',
      'Pick ownership unavailable.': 'No se sabe de quién es cada selección.',
      'Pick ownership unavailable': 'No se sabe de quién es cada selección',
      Pick: 'Selección',
      'Original team / Pick owner': 'Equipo original / Dueño de la selección',
      'Draft move': 'Movimiento',
      'Awaiting final': 'Espera la final',
      Projected: 'Proyectado',
      'Rank 1 = lowest Max PF overall. Draft movement compares original slots before trades.': 'Puesto 1 = el Max PF más bajo de todos. El movimiento compara los puestos originales, antes de los intercambios.',
      'Rookie draft order': 'Orden del draft de novatos',
      'Waiting for complete traded pick ownership before sharing the final order.': 'Falta saber de quién es cada selección intercambiada para compartir el orden final.',
      'Text copied': 'Texto copiado',
      'Copy text': 'Copiar texto',
      'Checking…': 'Revisando el orden…',
      Refresh: 'Actualizar',
      'Select and copy for Sleeper': 'Selecciona y copia para Sleeper',
      'Checks every 5 minutes while open.': 'Se revisa cada 5 minutos mientras está abierto.',
      'Could not refresh Sleeper.': 'No se pudo actualizar desde Sleeper.',
      'Waiting for complete standings.': 'Falta la clasificación completa.',
      'Waiting for complete Sleeper rosters and playoff settings.': 'Faltan las plantillas completas y los ajustes de playoffs de Sleeper.',
      'Waiting for the full Sleeper playoff field, including byes.': 'Faltan todos los equipos de los playoffs de Sleeper, incluidos los que descansan.',
      'Waiting for Sleeper Max PF. No points-for substitution.': 'Falta el Max PF de Sleeper. No se usan los puntos a favor en su lugar.',
      'This league uses a custom draft order. Check the commissioner’s draft settings.': 'Esta liga usa un orden de draft propio. Revisa los ajustes de draft del comisionado.',
      'League unavailable': 'Liga no disponible',
      'Worst record first': 'Primero el peor récord',
      'Lowest Max PF first': 'Primero el Max PF más bajo',
      'Lowest points scored first': 'Primero quien menos puntos anotó',
      'Reverse original seed': 'Orden inverso de clasificación a playoffs',
      'Elimination round, then seed': 'Ronda de eliminación y después puesto en playoffs',
      'Elimination round, then Max PF': 'Ronda de eliminación y después Max PF',
      'Elimination round, then points scored': 'Ronda de eliminación y después puntos anotados',
      'Non-playoff': 'Fuera de playoffs',
      Champion: 'Campeón',
      'Runner-up': 'Subcampeón',
      'Playoffs are still underway. Projected picks can change as results come in.': 'Los playoffs siguen en juego. Las selecciones proyectadas pueden cambiar con los resultados.',
      'Biggest Max PF gain': 'Mayor subida de Max PF',
      'Top Max PF change': 'Mejor cambio de Max PF',
      'Best lineup efficiency': 'Alineación más eficiente',
      'Most first-rounders': 'Más selecciones de primera ronda',
      Record: 'Récord',
      'Max PF': 'Max PF',
      'Reverse rank': 'Puesto inverso',
      'Points scored': 'Puntos anotados',
      Efficiency: 'Eficiencia',
      'Next draft': 'Próximo draft',
      Same: 'Igual',

      // Rookie picks, all rounds
      'Auction draft · See the draft room for nomination order and adjusted budgets.': 'Draft de subasta · Mira el orden de nominación y los presupuestos en la sala de draft.',
      'My picks & all rounds': 'Mis selecciones y todas las rondas',
      linear: 'lineal',
      snake: 'serpiente',
      'See the draft room for settled trades or forfeitures.': 'Mira en la sala de draft los intercambios cerrados y las selecciones perdidas.',
      'Projected ownership reflects recorded trades. Conditional picks settle when the room opens.': 'Los dueños proyectados siguen los intercambios registrados. Las selecciones condicionales se deciden cuando abre la sala.',
      'Championship scenario': 'Resultado de la final',
      'Current projection': 'Proyección actual',
      'What if · This preview does not change the official order.': 'Supuesto · Esta vista no cambia el orden oficial.',
      'My picks': 'Mis selecciones',
      'Select your team': 'Elige tu equipo',
      Acquired: 'Recibidas',
      'Traded away': 'Entregadas',
      'Ownership unavailable. Showing original slots only.': 'No se sabe de quién es cada selección. Solo se muestran los puestos originales.',
      'View round': 'Ver ronda',
      '* Projected pick': '* Selección proyectada',
      Unchanged: 'Sin cambios',
    },
    patterns: [
      // Commissioner Hub tools
      [/^Google Sheets request failed \((\d+)\)\.$/, (m) => `Google Sheets no respondió bien (${m[1]}).`],
      [/^The head commissioner hasn’t given you (.+) permission in this league\.$/, (m) =>
        `El comisionado principal no te ha dado permiso de ${m[1]!.split(' and ').map((s) => SCOPES_ES[s] ?? s).join(' y ')} en esta liga.`],
      [/^(\d+) trade or waiver decisions$/, (m) => `${m[1]} ${m[1] === '1' ? 'decisión' : 'decisiones'} sobre intercambios o reclamos`],
      [/^(.+) from ([\d.]+)× to ([\d.]+)×$/, (m, w) => `${w(m[1]!)} de ${m[2]}× a ${m[3]}×`],
      [/^Replace (.+) with (.+) in roto scoring$/, (m, w) => `Cambiar ${w(m[1]!)} por ${w(m[2]!)} en la puntuación roto`],
      [/^Remove (.+) from roto scoring$/, (m, w) => `Quitar ${w(m[1]!)} de la puntuación roto`],
      [/^Change (.+) from (\S+) to (\S+) points$/, (m, w) => `Cambiar ${w(m[1]!)} de ${m[2]} a ${m[3]} puntos`],

      // Tournament cut
      [/^Done — (\d+) advanced, (\d+) eliminated\. Nothing was created on any platform\.$/, (m) =>
        `Listo: ${n1(m[1]!, 'avanzó', 'avanzaron')} y ${n1(m[2]!, 'quedó eliminado', 'quedaron eliminados')}. No se creó nada en ninguna plataforma.`],
      [/^Round (\d+)$/, (m) => `Ronda ${m[1]}`],
      [/^(\d+) advance$/, (m) => n1(m[1]!, 'avanza', 'avanzan')],
      [/^(\d+) eliminated\.$/, (m) => `${n1(m[1]!, 'eliminado', 'eliminados')}.`],
      [/^(\d+) of (\d+) advance$/, (m) => `${m[1] === '1' ? 'Avanza' : 'Avanzan'} ${m[1]} de ${m[2]}`],
      [/^(\d+) on the bubble$/, (m) => `${m[1]} en la burbuja`],
      [/^Type (\S+) to confirm$/, (m) => `Escribe ${m[1]} para confirmar`],
      [/^Advance (\d+), eliminate (\d+)$/, (m) => `Avanzan ${m[1]}, se eliminan ${m[2]}`],
      [/^(.+) advances nobody — check the settings before running this\.$/, (m) => `En ${m[1]} no avanza nadie: revisa los ajustes antes de hacer el corte.`],
      [/^(.+) advances (\d+) from a field of (\d+) — nobody would be eliminated\.$/, (m) => `En ${m[1]} avanzan ${m[2]} de ${m[3]}: no se eliminaría a nadie.`],
      [/^(.+) has no scored managers, so there is nothing to rank\.$/, (m) => `${m[1]} no tiene mánagers con puntos, así que no hay nada que clasificar.`],
      [/^(\d+) managers? (?:has|have) no matching team, so they have no record\. Running now eliminates them for a missing link rather than a lost season — link them first\.$/, (m) =>
        m[1] === '1'
          ? '1 mánager no tiene un equipo vinculado, así que no tiene récord. Si haces el corte ahora, quedaría eliminado por falta del vínculo y no por su temporada: vincúlalo primero.'
          : `${m[1]} mánagers no tienen un equipo vinculado, así que no tienen récord. Si haces el corte ahora, quedarían eliminados por falta del vínculo y no por su temporada: vincúlalos primero.`],
      [/^The stalest league last synced (\d+) hours ago\. Re-sync before cutting anybody on these numbers\.$/, (m) =>
        `La liga más atrasada se sincronizó hace ${m[1]} horas. Vuelve a sincronizar antes de eliminar a alguien con estos números.`],

      // Zombie season renewal
      [/^Prepare season (\d+)$/, (m) => `Preparar la temporada ${m[1]}`],
      [/^(\d+) · Archived after completion$/, (m) => `${m[1]} · Se archiva al terminar`],
      [/^(\d+) · Fresh season$/, (m) => `${m[1]} · Temporada nueva`],
      [/^Your season (\d+) field$/, (m) => `Así queda la temporada ${m[1]}`],
      [/^(\d+) seats$/, (m) => n1(m[1]!, 'plaza', 'plazas')],
      [/^(\d+) over capacity$/, (m) => `${m[1]} por encima de las plazas`],
      [/^(\d+) open seats$/, (m) => n1(m[1]!, 'plaza libre', 'plazas libres')],
      [/^Create season (\d+)$/, (m) => `Crear la temporada ${m[1]}`],
      [/^Season (\d+) is ready\.$/, (m) => `La temporada ${m[1]} está lista.`],
      [/^Open next-season draft (\d+)$/, (m) => `Abrir el draft ${m[1]} de la próxima temporada`],
      [/^(\d+) total seats\. Added capacity stays open and must be filled before that draft starts\. Completed leagues and results stay archived\.$/, (m) =>
        `${m[1]} plazas en total. Las plazas que añadas quedan libres y deben llenarse antes de que empiece ese draft. Las ligas y los resultados terminados quedan archivados.`],
      [/^(\d+)\/(\d+) returning managers$/, (m) => `${m[1]}/${m[2]} mánagers que vuelven`],
      [/^Season (\d+) destination$/, (m) => `Destino para la temporada ${m[1]}`],
      [/^From (.+)$/, (m) => `De ${m[1]}`],
      [/^Destination for (.+)$/, (m) => `Destino de ${m[1]}`],
      [/^(\d+–\d+) of (\d+)$/, (m) => `${m[1]} de ${m[2]}`],

      // Sleeper rookie order
      [/^(\d+) first-round picks held$/, (m) => `Selecciones de primera ronda en ${m[1]}`],
      [/^(\d+) Rookie Draft$/, (m) => `Draft de novatos ${m[1]}`],
      [/^(\d+) teams$/, (m) => n1(m[1]!, 'equipo', 'equipos')],
      [/^(\d+) teams tied$/, (m) => `${m[1]} equipos empatados`],
      // The number alone: it stands under "Más selecciones de primera ronda", in a card too narrow for the word twice.
      [/^(\d+) picks?$/, (m) => m[1]!],
      [/^Confirmed · (\d+) picks$/, (m) => `Confirmadas · ${n1(m[1]!, 'selección', 'selecciones')}`],
      [/^Projected · (\d+) picks$/, (m) => `Proyectadas · ${n1(m[1]!, 'selección', 'selecciones')}`],
      [/^(\d+) confirmed · (\d+) projected$/, (m) => `${n1(m[1]!, 'confirmada', 'confirmadas')} · ${n1(m[2]!, 'proyectada', 'proyectadas')}`],
      [/^(\d+) traded first-round picks$/, (m) => `${m[1]} ${m[1] === '1' ? 'selección' : 'selecciones'} de primera ronda en otras manos`],
      [/^Traded to (.+)$/, (m) => `Ahora es de ${m[1]}`],
      [/^Rank (\S+) → (\S+)$/, (m) => `Puesto ${m[1]} → ${m[2]}`],
      [/^(\d+) (earlier|later)$/, (m) => `${m[1]} ${m[2] === 'earlier' ? 'antes' : 'después'}`],
      [/^from (\d+\.\d+)$/, (m) => `era la ${m[1]}`],
      [/^([+-]?\d+) W$/, (m) => `${m[1]} V`],
      [/^Updated (.+)$/, (m) => `Actualizado: ${m[1]}`],
      [/^Seed (\d+)$/, (m) => `Clasificado ${m[1]}`],
      [/^(\d+)(?:st|nd|rd|th) place$/, (m) => `Puesto ${m[1]}`],
      [/^Lost in (Final|Semifinal|Quarterfinal|Round (\d+))$/, (m) =>
        `Perdió en ${m[2] ? `la ronda ${m[2]}` : m[1] === 'Final' ? 'la final' : m[1] === 'Semifinal' ? 'semifinales' : 'cuartos de final'}`],
      [/^(Seed \d+) · (.+)$/, (m, w) => `${w(m[1]!)} · ${w(m[2]!)}`],
      [/^The championship will decide the last two picks\. The runner-up gets (\S+) and the champion gets (\S+)\.$/, (m) =>
        `La final decide las dos últimas selecciones. El subcampeón recibe la ${m[1]} y el campeón la ${m[2]}.`],
      [/^(Worst record first|Lowest Max PF first|Lowest points scored first)(?:\. Playoffs by (.+?))?(\. Runner-up second last, champion last)?\.$/, (m, w) => {
        const playoffs = m[2] ? PLAYOFF_RULES_ES[m[2]] ?? m[2] : null
        return `${w(m[1]!)}.${playoffs ? ` Playoffs: ${playoffs}.` : ''}${m[3] ? ' El subcampeón es el penúltimo y el campeón, el último.' : ''}`
      }],
      [/^(Manager changed\. )?(?:Max PF (held steady|rose ([\d.]+)|fell ([\d.]+))(?: with the same win total\.| and the team won (\d+) (more|fewer) games?\.)|Previous season unavailable\.)(?: (.+) owns this team’s (projected )?(\S+) pick\.)?$/, (m) => {
        const moved = m[3] ? `El Max PF subió ${m[3]}` : m[4] ? `El Max PF bajó ${m[4]}` : 'El Max PF se mantuvo igual'
        const won = m[5]
          ? `y el equipo ganó ${m[5]} ${m[5] === '1' ? 'partido' : 'partidos'} ${m[6] === 'more' ? 'más' : 'menos'}.`
          : 'con las mismas victorias.'
        const season = m[2] ? `${moved} ${won}` : 'No hay datos de la temporada anterior.'
        const owner = m[7] ? ` ${m[7]} tiene la selección ${m[9]}${m[8] ? ' proyectada' : ''} de este equipo.` : ''
        return `${m[1] ? 'Cambió el mánager. ' : ''}${season}${owner}`
      }],

      // Rookie picks, all rounds
      [/^(\d+) rounds$/, (m) => n1(m[1]!, 'ronda', 'rondas')],
      [/^(.+) wins$/, (m) => `Gana ${m[1]}`],
      [/^Owned \((\d+)\)$/, (m) => `Tienes (${m[1]})`],
      [/^(\d+\.\d+\*?) from (.+)$/, (m) => `${m[1]} de ${m[2]}`],
      [/^(\d+\.\d+\*?) to (.+)$/, (m) => `${m[1]} a ${m[2]}`],
      [/^(\d+) (earlier|later) from (\d+\.\d+)$/, (m) => `${m[1]} ${m[2] === 'earlier' ? 'antes' : 'después'} que ${m[3]}`],
    ],
  },
}

/** `playoffLabel` as it sits inside the rule sentence, in lower case. */
const PLAYOFF_RULES_ES: Record<string, string> = {
  'reverse original seed': 'orden inverso de clasificación',
  'elimination round, then seed': 'ronda de eliminación y después puesto',
  'elimination round, then max pf': 'ronda de eliminación y después Max PF',
  'elimination round, then points scored': 'ronda de eliminación y después puntos anotados',
  'worst record first': 'primero el peor récord',
  'lowest max pf first': 'primero el Max PF más bajo',
}

/** Every English sentence with a fixed translation, for the tests that keep this file in step with the code. */
export const COMMISSIONER_WORD_KEYS: readonly string[] = Object.keys(WORDS.es!.exact)

/** An English commissioner sentence in the reader's language; English and unknown text come back unchanged. */
export function commissionerWords(language: string | null | undefined, english: string): string {
  const words = language ? WORDS[language] : undefined
  if (!words || !english) return english
  const exact = words.exact[english]
  if (exact !== undefined) return exact
  for (const [pattern, build] of words.patterns) {
    const m = pattern.exec(english)
    if (m) return build(m, (part) => commissionerWords(language, part))
  }
  // A stat or category name inside a rule ("Passing TD") is already in the settings dictionary.
  return hubText(language ?? 'en', english)
}
