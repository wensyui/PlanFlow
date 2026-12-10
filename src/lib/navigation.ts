export type AppPage =
  | 'home'
  | 'project-list'
  | 'projects'
  | 'today'
  | 'calendar'
  | 'schedule'
  | 'checkin'
  | 'stats'
  | 'reviews'
  | 'templates'
  | 'settings'
  | 'ai'
  | 'assistant'
  | 'ai-lab'
  | 'data-management'
  | 'more'

export const APP_PAGES: AppPage[] = [
  'home', 'project-list', 'projects', 'today', 'calendar', 'schedule',
  'checkin', 'stats', 'reviews', 'templates', 'settings', 'ai', 'assistant', 'ai-lab', 'data-management', 'more',
]

export const PAGE_TITLES: Record<AppPage, string> = {
  home: '总览',
  'project-list': '项目',
  projects: '项目详情',
  today: '今日任务',
  calendar: '日历',
  schedule: '每日计划',
  checkin: '常驻打卡',
  stats: '复盘统计',
  reviews: '复盘历史',
  templates: '项目模板',
  settings: '设置与数据',
  ai: 'AI 管理',
  assistant: 'AI 助手',
  'ai-lab': 'AI 测试',
  'data-management': '数据管理',
  more: '我的',
}

/** Pages reached from 「我的」 or a deeper entry. They hide the primary bottom nav on mobile. */
export const SECONDARY_PAGES: AppPage[] = [
  'today', 'schedule', 'templates', 'stats', 'reviews', 'settings', 'ai', 'assistant', 'ai-lab', 'data-management',
]

/** Fallback parent when a secondary page is opened directly (no in-app history entry). */
export const PAGE_PARENTS: Partial<Record<AppPage, AppPage>> = {
  today: 'more',
  schedule: 'more',
  templates: 'more',
  stats: 'more',
  reviews: 'stats',
  settings: 'more',
  ai: 'more',
  assistant: 'more',
  'ai-lab': 'more',
  'data-management': 'settings',
}

export function isSecondaryPage(page: AppPage): boolean {
  return SECONDARY_PAGES.includes(page)
}

export function normalizePage(value: unknown): AppPage | null {
  return typeof value === 'string' && (APP_PAGES as string[]).includes(value) ? value as AppPage : null
}

export function pageFromHash(hash: string): AppPage {
  return normalizePage(hash.replace(/^#\/?/, '')) ?? 'home'
}

export function readInitialPage(locationLike: { hash: string } | undefined = typeof window === 'undefined' ? undefined : window.location): AppPage {
  return locationLike ? pageFromHash(locationLike.hash) : 'home'
}
