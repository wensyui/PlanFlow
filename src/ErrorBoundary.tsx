import { Component, type ErrorInfo, type ReactNode } from 'react'
import { localDateString } from './date'
import {
  CORRUPT_BACKUP_PREFIX,
  clearStoredProjects,
  downloadText,
  readRawProjects,
  saveRawBackup,
} from './storage'

interface Props {
  children: ReactNode
}

interface State {
  error: unknown
  confirmReset: boolean
  notice: string
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, confirmReset: false, notice: '' }

  static getDerivedStateFromError(error: unknown): State {
    return { error, confirmReset: false, notice: '' }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('PlanFlow 渲染错误', error, info)
  }

  handleReload = (): void => {
    window.location.reload()
  }

  handleExport = (): void => {
    const raw = readRawProjects()
    if (!raw) return
    downloadText(raw, `planflow-raw-${localDateString()}.json`)
  }

  handleReset = (): void => {
    const raw = readRawProjects()
    if (raw && !saveRawBackup(raw, CORRUPT_BACKUP_PREFIX)) {
      this.setState({ notice: '原始数据备份失败，已取消恢复。请先手动复制或导出数据。' })
      return
    }
    this.setState({ confirmReset: true, notice: '' })
  }

  confirmReset = (): void => {
    clearStoredProjects()
    window.location.reload()
  }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    const message = error instanceof Error ? error.message : String(error)
    const hasRaw = Boolean(readRawProjects())

    return (
      <div className="error-fallback">
        <div className="error-card">
          <div className="eyebrow">PLANFLOW RECOVERY</div>
          <h1>页面遇到了一个错误</h1>
          <p>当前数据没有被自动删除。你可以先导出本地原始数据，再尝试恢复。</p>
          <pre className="error-detail">{message}</pre>
          <div className="error-actions">
            <button className="primary-btn" type="button" onClick={this.handleReload}>重新加载</button>
            <button className="secondary-btn" type="button" onClick={this.handleExport} disabled={!hasRaw}>导出本地原始数据</button>
            <button className="secondary-btn" type="button" onClick={this.handleReset}>备份并恢复示例数据</button>
          </div>
          {this.state.notice && <p className="conflict-warning">{this.state.notice}</p>}
          {this.state.confirmReset && <div className="conflict-warning"><p>将清除本地数据并恢复示例数据。此操作不可撤销，确定继续？</p><div className="modal-actions"><button className="secondary-btn" type="button" onClick={()=>this.setState({confirmReset:false})}>取消</button><button className="danger-btn" type="button" onClick={this.confirmReset}>确认恢复</button></div></div>}
          <p className="error-hint">如果正在使用云端账号，恢复示例数据只影响当前浏览器，不会删除云端数据。</p>
        </div>
      </div>
    )
  }
}
