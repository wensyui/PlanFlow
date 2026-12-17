export function formatAiTokens(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '未知'
  return Math.max(0, Math.trunc(value)).toLocaleString('zh-CN')
}

export function formatAiCost(value: number | null | undefined, options: { precise?: boolean } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) return '未知'
  if (value > 0 && value < 0.005) return formatAiCostExact(value)
  const digits = options.precise ? 6 : 2
  const text = value.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '')
  return `¥${digits === 2 ? value.toFixed(2) : text}`
}

export function formatAiCostExact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) return '未知'
  if (value > 0 && value < 1e-8) return '< ¥0.00000001'
  return `¥${value.toFixed(value===Number(value.toFixed(6))?6:8)}`
}

export function formatAiPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) return '未知'
  return `¥${value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}`
}

export function formatAiUnknownCount(value: number): string {
  return value > 0 ? `${value} 条未知` : ''
}
