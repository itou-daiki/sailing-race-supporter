import type { OperationalMessage } from './domain'

export type FieldReportKind =
  | 'mark-recorded'
  | 'position-verified'
  | 'moving'
  | 'wind-change'
  | 'mark-problem'
  | 'radio-check'

export interface FieldReportPreset {
  kind: FieldReportKind
  label: string
  body: string
  priority: OperationalMessage['priority']
}

function reportPrefix(assignment: string | undefined): string {
  const normalized = assignment?.trim()
  return `【${normalized || '運営担当'}】`
}

export function buildFieldReportPresets(assignment?: string): readonly FieldReportPreset[] {
  const prefix = reportPrefix(assignment)
  return [
    {
      kind: 'mark-recorded',
      label: '投下・記録済み',
      body: `${prefix}マークを投下し、投下地点を記録しました。`,
      priority: 'normal',
    },
    {
      kind: 'position-verified',
      label: '位置確認OK',
      body: `${prefix}計画位置と投下地点の差を確認しました。位置確認OKです。`,
      priority: 'normal',
    },
    {
      kind: 'moving',
      label: '移動開始',
      body: `${prefix}次の配置先へ移動を開始します。`,
      priority: 'normal',
    },
    {
      kind: 'wind-change',
      label: '風が変化',
      body: `${prefix}風向・風速に変化があります。再測定して共有します。`,
      priority: 'confirm',
    },
    {
      kind: 'mark-problem',
      label: 'マーク異常',
      body: `${prefix}マーク位置または係留に異常があります。状況を確認し、指示をお願いします。`,
      priority: 'urgent',
    },
    {
      kind: 'radio-check',
      label: '無線応答願い',
      body: `${prefix}無線で応答を確認できません。アプリで応答をお願いします。`,
      priority: 'confirm',
    },
  ]
}
