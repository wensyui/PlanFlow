import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { AiUsageTrendDay } from '../../lib/ai/types'
import { formatAiCost, formatAiTokens, formatAiUnknownCount } from '../../lib/ai/format'

const DEFAULT_WIDTH = 900
const MIN_WIDTH = 280

function safeCost(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0
}

function axisMax(rows: AiUsageTrendDay[]): number {
  const max = Math.max(0, ...rows.map(row => safeCost(row.knownCostCny)))
  if (max === 0) return 1
  const magnitude = 10 ** Math.floor(Math.log10(max))
  const step = magnitude / 4
  return Math.ceil(max / step) * step
}

function axisLabel(value: number): string {
  if (value === 0) return '¥0'
  if (value < 0.01) return `¥${value.toFixed(4)}`
  if (value < 1) return `¥${value.toFixed(2)}`
  return `¥${value.toFixed(1)}`
}

function shortDate(value: string): string {
  return value.length >= 10 ? value.slice(5) : value
}

export function AiTrendChart({ trend, timezone }: { trend: AiUsageTrendDay[]; timezone: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const [chartWidth, setChartWidth] = useState(DEFAULT_WIDTH)
  const svgRef = useRef<SVGSVGElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const rows = useMemo(() => trend.length ? trend : [], [trend])
  const max = useMemo(() => axisMax(rows), [rows])
  const compact = chartWidth < 480
  const viewHeight = compact ? 236 : 260
  const margin = compact
    ? { top: 16, right: 10, bottom: 36, left: 44 }
    : { top: 18, right: 18, bottom: 38, left: 64 }
  const plotWidth = chartWidth - margin.left - margin.right
  const plotHeight = viewHeight - margin.top - margin.bottom
  useEffect(() => {
    const node = canvasRef.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width
      if (width) setChartWidth(Math.max(MIN_WIDTH, Math.round(width)))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const hasAnyRequest = rows.some(row => row.requests > 0)
  const hasKnownCost = rows.some(row => safeCost(row.knownCostCny) > 0)
  const unknownCount = rows.reduce((sum, row) => sum + Math.max(0, row.unknownCostCount || 0), 0)
  const points = rows.map((row, index) => {
    const x = rows.length <= 1 ? margin.left + plotWidth / 2 : margin.left + (index / (rows.length - 1)) * plotWidth
    const y = margin.top + plotHeight - (safeCost(row.knownCostCny) / max) * plotHeight
    return { x, y, row, index }
  })
  const linePath = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ')
  const areaPath = points.length
    ? `${linePath} L ${points[points.length - 1].x} ${margin.top + plotHeight} L ${points[0].x} ${margin.top + plotHeight} Z`
    : ''
  const labelIndexes = rows.length <= 1
    ? [0]
    : [...new Set([0, Math.round((rows.length - 1) / 4), Math.round((rows.length - 1) / 2), Math.round((rows.length - 1) * 3 / 4), rows.length - 1])]
  const active = hover !== null ? points[hover] : null
  const tooltipLeft = active ? Math.max(10, Math.min(90, active.x / chartWidth * 100)) : 0

  const onPointerMove = (event: PointerEvent<SVGRectElement>) => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect || rows.length === 0) return
    const ratio = (event.clientX - rect.left) / rect.width
    const chartX = ratio * chartWidth
    const index = Math.round(((chartX - margin.left) / plotWidth) * (rows.length - 1))
    setHover(Math.max(0, Math.min(rows.length - 1, index)))
  }

  return <div className="ai-trend-chart" data-ai-trend-chart>
    <div className="ai-trend-chart-head"><span>费用趋势</span><small>{rows.length} 天 · {timezone}</small></div>
    <div className="ai-trend-chart-canvas" ref={canvasRef}>
      <svg ref={svgRef} viewBox={`0 0 ${chartWidth} ${viewHeight}`} role="img" aria-label={`最近 ${rows.length} 天 AI 费用趋势`} onPointerLeave={() => setHover(null)}>
        <title>最近 {rows.length} 天 AI 费用趋势</title>
        <defs>
          <linearGradient id="aiTrendFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6d75df" stopOpacity="0.22"/>
            <stop offset="100%" stopColor="#6d75df" stopOpacity="0.015"/>
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map(ratio => {
          const y = margin.top + plotHeight - ratio * plotHeight
          const value = max * ratio
          return <g key={ratio}>
            <line className="ai-trend-grid-line" x1={margin.left} x2={chartWidth - margin.right} y1={y} y2={y}/>
            <text className="ai-trend-axis-label" x={margin.left - 9} y={y + 3} textAnchor="end">{axisLabel(value)}</text>
          </g>
        })}
        {areaPath && <path className="ai-trend-area" d={areaPath}/>}
        {linePath && <path className="ai-trend-line" d={linePath}/>}
        {points.map(point => {
          const showDot = point.row.knownCostCny > 0 && (point.index % 3 === 0 || point.index === points.length - 1 || point.index === hover)
          return showDot ? <circle key={point.row.date} className={`ai-trend-dot ${point.index === hover ? 'active' : ''}`} cx={point.x} cy={point.y} r={point.index === hover ? 4.5 : 3}/> : null
        })}
        {active && <line className="ai-trend-cursor" x1={active.x} x2={active.x} y1={margin.top} y2={margin.top + plotHeight}/>}
        {points.length > 0 && <rect className="ai-trend-hit" x={margin.left} y={margin.top} width={plotWidth} height={plotHeight} onPointerMove={onPointerMove} onPointerDown={onPointerMove}/>}
        {labelIndexes.map(index => {
          const row = rows[index]
          return row ? <text key={`label-${row.date}`} className="ai-trend-axis-label x" x={points[index].x} y={viewHeight - 10} textAnchor="middle">{shortDate(row.date)}</text> : null
        })}
      </svg>
      {active && <div className="ai-trend-tooltip" style={{ left: `${tooltipLeft}%` }} data-ai-trend-tooltip>
        <b>{active.row.date}</b>
        <span>费用 <strong>{formatAiCost(active.row.knownCostCny, { precise: true })}</strong></span>
        <span>请求 {active.row.requests} · {formatAiTokens(active.row.totalTokens)} Token</span>
        {active.row.unknownCostCount > 0 && <em>{formatAiUnknownCount(active.row.unknownCostCount)}</em>}
      </div>}
    </div>
    {!hasAnyRequest ? <p className="ai-trend-chart-note">最近 30 天暂无用量记录。</p> : !hasKnownCost ? <p className="ai-trend-chart-note">最近 30 天没有已知费用{unknownCount > 0 ? `，有 ${unknownCount} 条未知费用` : ''}。</p> : unknownCount > 0 ? <p className="ai-trend-chart-note">已知费用曲线不含 {unknownCount} 条未知费用。</p> : null}
  </div>
}
