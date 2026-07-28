import { describe, expect, it } from 'vitest'
import { buildFieldReportPresets } from '../src/fieldReports'

describe('field report presets', () => {
  it('adds the operator assignment to every report', () => {
    const reports = buildFieldReportPresets('1マーク（自分）')
    expect(reports).toHaveLength(6)
    expect(reports.every((report) => report.body.startsWith('【1マーク（自分）】'))).toBe(true)
  })

  it('requires confirmation for wind changes and marks a mark problem urgent', () => {
    const reports = buildFieldReportPresets('2マーク')
    expect(reports.find((report) => report.kind === 'wind-change')?.priority).toBe('confirm')
    expect(reports.find((report) => report.kind === 'mark-problem')?.priority).toBe('urgent')
  })

  it('uses a safe generic assignment when the member has not been assigned yet', () => {
    const reports = buildFieldReportPresets(' ')
    expect(reports[0]?.body).toContain('【運営担当】')
  })
})
