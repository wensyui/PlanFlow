import type { ActivePomodoro, PomodoroMode, PomodoroSettings } from '../types'

export const DEFAULT_LONG_BREAK_EVERY = 4
export const MIN_LONG_BREAK_EVERY = 2
export const MAX_LONG_BREAK_EVERY = 12

export interface PomodoroTransition {
  mode: PomodoroMode
  cycleFocusCount: number
}

export function clampLongBreakEvery(value: unknown, fallback = DEFAULT_LONG_BREAK_EVERY): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(MAX_LONG_BREAK_EVERY, Math.max(MIN_LONG_BREAK_EVERY, Math.round(value)))
    : fallback
}

export function clampMinutes(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(180, Math.max(1, Math.round(value)))
    : fallback
}

export function normalizePomodoroSettings(raw: Partial<PomodoroSettings> | null | undefined): PomodoroSettings {
  const source = raw ?? {}
  return {
    focusMinutes: clampMinutes(source.focusMinutes, 25),
    shortBreakMinutes: clampMinutes(source.shortBreakMinutes, 5),
    longBreakMinutes: clampMinutes(source.longBreakMinutes, 15),
    longBreakEvery: clampLongBreakEvery(source.longBreakEvery),
  }
}

export function phaseMinutes(mode: PomodoroMode, settings: PomodoroSettings): number {
  if (mode === 'focus') return clampMinutes(settings.focusMinutes, 25)
  if (mode === 'short') return clampMinutes(settings.shortBreakMinutes, 5)
  return clampMinutes(settings.longBreakMinutes, 15)
}

export function normalizeCycleFocusCount(value: unknown, settings: PomodoroSettings): number {
  const every = clampLongBreakEvery(settings.longBreakEvery)
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(every, Math.max(0, Math.round(value)))
}

/**
 * Advance the automatic cycle.
 *
 * - Focus completes: count +1. Reaching `longBreakEvery` starts a long break,
 *   otherwise a short break.
 * - Short break completes: back to focus with the same round count.
 * - Long break completes: back to focus and reset the cycle to 0.
 * - `countFocus: false` is used by manual skip: focus is not counted.
 */
export function nextPhase(
  mode: PomodoroMode,
  cycleFocusCount: number,
  settings: PomodoroSettings,
  options: { countFocus?: boolean } = {},
): PomodoroTransition {
  const every = clampLongBreakEvery(settings.longBreakEvery)
  const count = normalizeCycleFocusCount(cycleFocusCount, settings)
  if (mode === 'focus') {
    const nextCount = options.countFocus === false ? count : Math.min(every, count + 1)
    return {
      mode: nextCount >= every ? 'long' : 'short',
      cycleFocusCount: nextCount,
    }
  }
  if (mode === 'long') return { mode: 'focus', cycleFocusCount: 0 }
  return { mode: 'focus', cycleFocusCount: count }
}

export function upcomingPhase(settings: PomodoroSettings, cycleFocusCount: number): PomodoroTransition {
  return nextPhase('focus', cycleFocusCount, settings)
}

export function createActivePomodoro(
  mode: PomodoroMode,
  cycleFocusCount: number,
  settings: PomodoroSettings,
  options: { taskId?: string; deviceId?: string; now?: number; sessionId: string },
): ActivePomodoro {
  const now = options.now ?? Date.now()
  const minutes = phaseMinutes(mode, settings)
  return {
    mode,
    startedAt: new Date(now).toISOString(),
    endsAt: new Date(now + minutes * 60000).toISOString(),
    remainingSeconds: null,
    deviceId: options.deviceId ?? '',
    cycleFocusCount: normalizeCycleFocusCount(cycleFocusCount, settings),
    minutes,
    sessionId: options.sessionId,
    ...(options.taskId ? { taskId: options.taskId } : {}),
  }
}

export function phaseLabel(mode: PomodoroMode): string {
  return mode === 'focus' ? '专注' : mode === 'short' ? '短休息' : '长休息'
}
