import type { Project } from '../../../types'
import { isDateString, localDateString } from '../../../date'

/** Only read access to the signed-in user's in-memory plan document. */
export type AiCommandPermission = 'plan:read'

export const AI_COMMAND_MAX_ITEMS = 50
export const AI_COMMAND_DEFAULT_LIMIT = 20
export const AI_COMMAND_MAX_TEXT = 200
export const AI_COMMAND_MAX_TAGS = 10
export const AI_COMMAND_MAX_TAG_TEXT = 40
export const AI_COMMAND_MAX_CALENDAR_DAYS = 62
export const AI_COMMAND_MAX_TREND = 12
export const AI_COMMAND_MAX_IMPORTANT_DAYS = 14

export interface AiCommandContext {
  readonly projects: readonly Project[]
  readonly today: string
  readonly permissions: ReadonlySet<AiCommandPermission>
}

export interface AiCommandParameterSchema {
  readonly name: string
  readonly type: 'string' | 'date' | 'boolean' | 'integer' | 'enum'
  readonly required: boolean
  readonly description: string
  readonly values?: readonly string[]
  readonly minimum?: number
  readonly maximum?: number
}

export interface AiCommandDefinition {
  readonly name: string
  readonly description: string
  readonly permission: AiCommandPermission
  readonly parameters: readonly AiCommandParameterSchema[]
  readonly parse: (input: unknown) => unknown
  readonly execute: (context: AiCommandContext, params: unknown) => unknown
}

export interface AiCommandMetadata {
  readonly name: string
  readonly description: string
  readonly permission: AiCommandPermission
  readonly parameters: readonly AiCommandParameterSchema[]
}

export type AiCommandErrorCode =
  | 'unknown_command'
  | 'permission_denied'
  | 'invalid_params'
  | 'not_found'
  | 'internal_error'

export interface AiCommandErrorPayload {
  readonly code: AiCommandErrorCode
  readonly message: string
}

export interface AiCommandSuccess {
  readonly ok: true
  readonly command: string
  readonly data: unknown
}

export interface AiCommandFailure {
  readonly ok: false
  readonly command: string | null
  readonly error: AiCommandErrorPayload
}

export type AiCommandResult = AiCommandSuccess | AiCommandFailure

/** Thrown by parameter parsers; the registry converts it to invalid_params. */
export class AiCommandValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AiCommandValidationError'
  }
}

/** Thrown when a detail lookup targets data outside the allowed scope. */
export class AiCommandLookupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AiCommandLookupError'
  }
}

export interface AiCommandContextOptions {
  /** Must be supplied explicitly; missing permissions deny every command. */
  readonly permissions: Iterable<AiCommandPermission>
  readonly today?: string
}

/**
 * Wraps the caller's already-loaded document. This layer has no storage,
 * network or database access, so commands cannot reach another user's data.
 */
export function createCommandContext(
  projects: readonly Project[],
  options: AiCommandContextOptions,
): AiCommandContext {
  const today = options.today && isDateString(options.today) ? options.today : localDateString()
  return Object.freeze({
    projects: Array.isArray(projects) ? projects : [],
    today,
    permissions: new Set(options.permissions ?? []),
  })
}
