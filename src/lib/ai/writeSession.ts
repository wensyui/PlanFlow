import type { Project } from '../../types'
import {
  executeWriteCandidate,
  type AiWriteCandidate,
  type ValidateWriteOptions,
} from './writeOperations'
import type { AiWriteErrorCode, AiWriteResult } from './writeProtocol'
import { isAiWriteFailure } from './writeProtocol'

export interface AiWriteApplyOutcome {
  ok?: boolean
  error?: string
  cloud?: 'local' | 'pending'
}

export interface AiWriteConfirmOptions extends ValidateWriteOptions {
  newTaskId?: string
  /** The App passes updateProjects here; the session never imports it. */
  apply: (next: Project[]) => AiWriteApplyOutcome | void
}

export interface AiWriteConfirmed {
  status: 'applied'
  cloud: 'local' | 'pending'
  taskId: string
}

function fail(code: AiWriteErrorCode, error: string): { ok: false; code: AiWriteErrorCode; error: string } {
  return { ok: false, code, error }
}

/**
 * App-lifetime guard against duplicate submissions. A failed apply is not
 * marked as applied, so the user can retry after fixing the cause.
 */
export class AiWriteSession {
  private applied = new Set<string>()

  hasApplied(operationId: string): boolean {
    return this.applied.has(operationId)
  }

  markApplied(operationId: string): void {
    if (operationId) this.applied.add(operationId)
  }

  reset(): void {
    this.applied.clear()
  }

  confirm(
    candidate: AiWriteCandidate,
    projects: readonly Project[],
    options: AiWriteConfirmOptions,
  ): AiWriteResult<AiWriteConfirmed> {
    if (!candidate || typeof candidate.operationId !== 'string' || !candidate.operationId.trim()) {
      return fail('invalid_proposal', '候选操作无效')
    }
    if (this.applied.has(candidate.operationId)) {
      return fail('duplicate', '该操作已执行，不能重复提交')
    }
    const executed = executeWriteCandidate(candidate, projects, options)
    if (isAiWriteFailure(executed)) return fail(executed.code, executed.error)
    let outcome: AiWriteApplyOutcome | void
    try {
      outcome = options.apply(executed.value.projects)
    } catch (error) {
      return fail('apply_failed', error instanceof Error ? error.message : '写操作应用失败')
    }
    const applied = outcome as AiWriteApplyOutcome | undefined
    if (applied && applied.ok === false) {
      return fail('apply_failed', applied.error || '写操作应用失败')
    }
    this.applied.add(candidate.operationId)
    return {
      ok: true,
      value: {
        status: 'applied',
        cloud: applied?.cloud === 'pending' ? 'pending' : 'local',
        taskId: executed.value.taskId,
      },
    }
  }
}
