import type { ActiveTimer, TimeEntry } from '../types'
import { valuesEqual } from '../stableJson'
import { elapsedTimerSeconds } from './meta'

export interface TimerResolution {
  activeTimer: ActiveTimer | null
  archived: TimeEntry[]
  conflict: boolean
}

function sameMomentAndTask(a: ActiveTimer, b: ActiveTimer): boolean {
  return a.taskId === b.taskId && a.startedAt === b.startedAt
}

function compareTimers(a: ActiveTimer, b: ActiveTimer): number {
  if (a.startedAt !== b.startedAt) return a.startedAt < b.startedAt ? -1 : 1
  if (a.taskId !== b.taskId) return a.taskId < b.taskId ? -1 : 1
  return a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0
}

/**
 * Deterministic resolution for two active timers created on different tabs/devices.
 * The earlier timer keeps running. Time already recorded by the losing timer is
 * converted into a conflict TimeEntry instead of being silently discarded.
 */
export function resolveActiveTimers(
  base: ActiveTimer | null,
  local: ActiveTimer | null,
  remote: ActiveTimer | null,
  makeId: () => string,
  now = Date.now(),
): TimerResolution {
  if (valuesEqual(local, remote)) return { activeTimer: local, archived: [], conflict: false }
  if (valuesEqual(local, base)) return { activeTimer: remote, archived: [], conflict: false }
  if (valuesEqual(remote, base)) return { activeTimer: local, archived: [], conflict: false }
  if (!local) return { activeTimer: remote, archived: [], conflict: false }
  if (!remote) return { activeTimer: local, archived: [], conflict: false }

  if (sameMomentAndTask(local, remote)) {
    const accumulatedSeconds = Math.max(local.accumulatedSeconds, remote.accumulatedSeconds)
    const runningSince = local.runningSince && remote.runningSince
      ? (local.runningSince < remote.runningSince ? local.runningSince : remote.runningSince)
      : local.runningSince ?? remote.runningSince
    return {
      activeTimer: {
        ...(accumulatedSeconds === local.accumulatedSeconds ? local : remote),
        accumulatedSeconds,
        runningSince,
      },
      archived: [],
      conflict: false,
    }
  }

  const [winner, loser] = compareTimers(local, remote) <= 0 ? [local, remote] : [remote, local]
  const seconds = elapsedTimerSeconds(loser, now)
  const archived: TimeEntry[] = seconds >= 1 ? [{
    id: makeId(),
    taskId: loser.taskId,
    projectId: loser.projectId,
    stageId: loser.stageId,
    startedAt: loser.startedAt,
    endedAt: new Date(now).toISOString(),
    seconds,
    source: 'timer-conflict',
    actualHoursApplied: false,
  }] : []
  return { activeTimer: winner, archived, conflict: true }
}
