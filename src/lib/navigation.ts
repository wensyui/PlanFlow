export type AppPage =
  | 'home'
  | 'project-list'
  | 'projects'
  | 'calendar'
  | 'important-days'
  | 'inbox'
  | 'schedule'
  | 'checkin'
  | 'stats'
  | 'reviews'
  | 'templates'
  | 'widgets'
  | 'settings'
  | 'ai'
  | 'assistant'
  | 'data-management'
  | 'more'

export const APP_PAGES: AppPage[] = [
  'home', 'project-list', 'projects', 'calendar', 'important-days', 'inbox', 'schedule',
  'checkin', 'stats', 'reviews', 'templates', 'widgets', 'settings', 'ai', 'assistant', 'data-management', 'more',
]

export const PAGE_TITLES: Record<AppPage, string> = {
  home: '总览',
  'project-list': '项目',
  projects: '项目详情',
  calendar: '日历',
  'important-days': '重要日',
  inbox: '临时任务',
  schedule: '每日计划',
  checkin: '常驻打卡',
  stats: '复盘统计',
  reviews: '复盘历史',
  templates: '项目模板',
  widgets: '桌面小组件',
  settings: '设置与数据',
  ai: 'AI 管理',
  assistant: 'AI 助手',
  'data-management': '数据管理',
  more: '我的',
}

/** Mobile bottom-navigation destinations. These share one root history entry. */
export const PRIMARY_PAGES: AppPage[] = ['home', 'project-list', 'calendar', 'checkin', 'more']

/** Pages reached from 「我的」 or a deeper entry. They hide the primary bottom nav on mobile. */
export const SECONDARY_PAGES: AppPage[] = [
  'important-days', 'inbox', 'schedule', 'templates', 'stats', 'reviews', 'widgets', 'settings', 'ai', 'assistant', 'data-management',
]

/** Fallback parent when a secondary page is opened directly (no in-app history entry). */
export const PAGE_PARENTS: Partial<Record<AppPage, AppPage>> = {
  projects: 'project-list',
  'important-days': 'more',
  inbox: 'more',
  schedule: 'more',
  templates: 'more',
  stats: 'more',
  reviews: 'stats',
  widgets: 'more',
  settings: 'more',
  ai: 'more',
  assistant: 'more',
  'data-management': 'settings',
}

export function isPrimaryPage(page: AppPage): boolean {
  return PRIMARY_PAGES.includes(page)
}

export function isSecondaryPage(page: AppPage): boolean {
  return SECONDARY_PAGES.includes(page)
}

export function normalizePage(value: unknown): AppPage | null {
  if (value === 'today') return 'home'
  return typeof value === 'string' && (APP_PAGES as string[]).includes(value) ? value as AppPage : null
}

export function pageFromHash(hash: string): AppPage {
  return normalizePage(hash.replace(/^#\/?/, '')) ?? 'home'
}

export function readInitialPage(locationLike: { hash: string } | undefined = typeof window === 'undefined' ? undefined : window.location): AppPage {
  return locationLike ? pageFromHash(locationLike.hash) : 'home'
}
