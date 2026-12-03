import type { Project } from './types'
import { valuesEqual } from './stableJson'

export type RemoteDecision = 'ignore' | 'ack' | 'apply' | 'conflict'

/**
 * Decide what to do with a Realtime/remote snapshot.
 * Version is the primary ordering; content equality handles echoes/duplicates.
 */
export function decideRemoteUpdate(args: {
  baseVersion: number
  incomingVersion: number
  incomingProjects: Project[]
  localProjects: Project[]
  ackProjects: Project[] | null
  localDirty: boolean
}): RemoteDecision {
  if (args.incomingVersion <= args.baseVersion) return 'ignore'
  if (args.ackProjects && valuesEqual(args.incomingProjects, args.ackProjects)) return 'ack'
  if (valuesEqual(args.incomingProjects, args.localProjects)) return 'ack'
  if (args.localDirty) return 'conflict'
  return 'apply'
}
