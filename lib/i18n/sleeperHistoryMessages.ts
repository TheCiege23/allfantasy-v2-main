const english = {
  status: { partial: 'Incomplete', source_unavailable: 'Provider data unavailable', failed: 'Import failed', pending: 'In progress', complete: 'Imported', unknown: 'Unchecked', skipped: 'Skipped' },
  verified: 'Verified',
  incomplete: 'Incomplete',
  provider: 'Provider gaps',
  unchecked: 'Unchecked',
  title: 'Sleeper history',
  note: 'A league can have multiple flags. Current sync is shown separately.',
  heading: 'History',
  lineups: 'Verified weekly lineups',
  eliminated: 'Team-weeks excluded after elimination',
  empty: 'Empty lineups awaiting review',
  trades: 'Verified trade IDs',
  unresolved: 'Trades with unverified managers',
  picks: 'Sleeper marked a draft complete but returned no picks.',
  wait: 'Wait for Sleeper to provide the missing data.',
  repair: 'Use Repair history to check available records.',
  checking: 'Checking previous seasons…',
}

const spanish: typeof english = {
  status: { partial: 'Incompleto', source_unavailable: 'Datos no disponibles', failed: 'Error al importar', pending: 'En curso', complete: 'Importado', unknown: 'Sin verificar', skipped: 'Omitido' },
  verified: 'Verificado',
  incomplete: 'Incompleto',
  provider: 'Datos no disponibles',
  unchecked: 'Sin verificar',
  title: 'Historial de Sleeper',
  note: 'Una liga puede tener varios avisos. La sincronización actual se muestra por separado.',
  heading: 'Historial',
  lineups: 'Alineaciones verificadas',
  eliminated: 'Semanas de equipos eliminados excluidas',
  empty: 'Alineaciones vacías por revisar',
  trades: 'IDs de intercambios verificados',
  unresolved: 'Intercambios con mánager sin verificar',
  picks: 'Sleeper indica que el draft terminó, pero no envió selecciones.',
  wait: 'Espera a que Sleeper publique los datos.',
  repair: 'Usa Reparar historial para revisar los datos disponibles.',
  checking: 'Comprobando temporadas anteriores…',
}

export function historyMessages(es: boolean) {
  return es ? spanish : english
}
