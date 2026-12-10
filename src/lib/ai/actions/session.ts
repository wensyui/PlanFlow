import type { Project } from '../../../types'
import type { AiWriteErrorCode, AiWriteResult } from '../writeProtocol'
import { isAiWriteFailure } from '../writeProtocol'
import {
  executeAiActionCandidate,
  type AiActionCandidate,
  type ExecuteActionOptions,
} from './candidate'

export interface AiActionApplyOutcome {
  ok?: boolean
  error?: string
  cloud?: 'local' | 'pending'
}

export interface AiActionConfirmOptions extends ExecuteActionOptions {
  apply: (next: Project[]) => AiActionApplyOutcome | void
}

export interface AiActionConfirmed {
  status: 'applied'
  cloud: 'local' | 'pending'
  resultId: string
}

function fail(code: AiWriteErrorCode, error: string): { ok: false; code: AiWriteErrorCode; error: string } {
  return { ok: false, code, error }
}

function operationIdOf(candidate: AiActionCandidate): string {
  return candidate.kind === 'task' ? candidate.candidate.operationId : candidate.candidate.operationId
}

/** App-lifetime duplicate guard shared by task, check-in and project actions. */
export class AiActionSession {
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
    candidate: AiActionCandidate,
    projects: readonly Project[],
    options: AiActionConfirmOptions,
  ): AiWriteResult<AiActionConfirmed> {
    const operationId = operationIdOf(candidate)
    if (!operationId) return fail('invalid_proposal', '候选操作缺少 operationId')
    if (this.applied.has(operationId)) return fail('duplicate', '该操作已执行，不能重复提交')
    const executed = executeAiActionCandidate(candidate, projects, options)
    if (isAiWriteFailure(executed)) return fail(executed.code, executed.error)
    let outcome: AiActionApplyOutcome | void
    try {
      outcome = options.apply(executed.value.projects)
    } catch (error) {
      return fail('apply_failed', error instanceof Error ? error.message : '写操作应用失败')
    }
    const applied = outcome as AiActionApplyOutcome | undefined
    if (applied && applied.ok === false) {
      return fail('apply_failed', applied.error || '写操作应用失败')
    }
    this.applied.add(operationId)
    return {
      ok: true,
      value: {
        status: 'applied',
        cloud: applied?.cloud === 'pending' ? 'pending' : 'local',
        resultId: executed.value.resultId,
      },
    }
  }
}
