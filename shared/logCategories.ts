export const categoryLabels = {
  audit: '監査',
  mark: 'マーク',
  wind: '風',
  current: '潮流',
  signal: '信号',
  schedule: '予告予定',
  passage: '先頭通過',
  finish: 'フィニッシュ',
  task: 'タスク',
  message: '連絡',
  position: '運営ボート位置',
}

export type LogCategory = keyof typeof categoryLabels

export function logFileName(eventSlug: string, raceId: string | null, category: LogCategory | 'all') {
  return [eventSlug, raceId ?? 'event', category, 'log'].join('-').replace(/[^a-zA-Z0-9_-]/g, '_')
}
