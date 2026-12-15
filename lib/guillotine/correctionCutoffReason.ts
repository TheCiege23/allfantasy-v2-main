/**
 * The elimination engine's answer while the stat-correction wait is still running: a deliberate wait, never a
 * failed chop. Its own file so the weekly driver can recognise it without importing the engine's value exports
 * (several suites mock the engine module whole).
 */
export const BEFORE_CORRECTION_CUTOFF_REASON = 'before stat correction cutoff'
