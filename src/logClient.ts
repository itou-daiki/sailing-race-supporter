import { logFileName, type LogCategory } from '../shared/logCategories'

export type EventLogCategory = LogCategory

export interface EventLogEntry {
  id: string
  raceId: string | null
  raceNumber: string | null
  className?: string | null
  receivedAt?: string
  sequence: number | null
  occurredAt: string
  category: EventLogCategory
  title: string
  actor: string
  detail: string
  eventHash: string | null
}

// Machine exports retain UTC. In the log and on paper use the same clock
// for an observation and its potentially much later receipt.
export function logDetail(entry: EventLogEntry, displayTime: (value: string) => string) {
  const detail = entry.detail || '詳細なし'
  return entry.receivedAt ? detail.replace(`受信 ${entry.receivedAt}`, `受信 ${displayTime(entry.receivedAt)}`) : detail
}

export interface EventLogResponse {
  format: 'srs-event-log'
  schemaVersion: number
  category?: LogCategory | 'all'
  createdAt: string
  createdBy?: string
  event?: {
    id: string
    slug: string
    name: string
  }
  raceId?: string | null
  entries: EventLogEntry[]
}

function endpoint(eventSlug: string, raceId: string | null, category: LogCategory | 'all', extra: Record<string, string> = {}): string {
  const parameters = new URLSearchParams(extra)
  if (category !== 'all') parameters.set('category', category)
  if (raceId) parameters.set('raceId', raceId)
  return `/api/events/${encodeURIComponent(eventSlug)}/logs?${parameters}`
}

export async function loadEventLogs(eventSlug: string, raceId: string | null, category: LogCategory | 'all' = 'all'): Promise<EventLogResponse> {
  const response = await fetch(endpoint(eventSlug, raceId, category, { limit: '300' }), { credentials: 'same-origin' })
  const body = await response.json() as EventLogResponse & { error?: string }
  if (!response.ok) throw new Error(body.error ?? `ログを取得できません (${response.status})`)
  if (category !== 'all' && body.category !== category) throw new Error('種別の一致を確認できません。再読み込みしてください')
  return body
}

export async function loadEventLogExport(eventSlug: string, raceId: string | null, category: LogCategory | 'all' = 'all'): Promise<EventLogResponse> {
  const response = await fetch(endpoint(eventSlug, raceId, category, { format: 'json', download: '1' }), { credentials: 'same-origin' })
  const body = await response.json() as EventLogResponse & { error?: string }
  if (!response.ok) throw new Error(body.error ?? `ログレポートを作成できません (${response.status})`)
  if (category !== 'all' && body.category !== category) throw new Error('種別の一致を確認できません。再読み込みしてください')
  return body
}

export async function downloadEventLog(eventSlug: string, raceId: string | null, format: 'json' | 'csv', category: LogCategory | 'all' = 'all'): Promise<void> {
  const response = await fetch(endpoint(eventSlug, raceId, category, { format, download: '1' }), { credentials: 'same-origin' })
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(body.error ?? `ログを書き出せません (${response.status})`)
  }
  if (category !== 'all' && response.headers.get('x-log-category') !== category) {
    throw new Error('種別の一致を確認できないため書き出しを保留しました')
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${logFileName(eventSlug, raceId, category)}.${format}`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}
