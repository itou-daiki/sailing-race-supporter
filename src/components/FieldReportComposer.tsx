import { AlertTriangle, CheckCircle2, Navigation, Radio, Wind } from 'lucide-react'
import { buildFieldReportPresets, type FieldReportKind, type FieldReportPreset } from '../fieldReports'

interface FieldReportComposerProps {
  assignment?: string
  onSelect: (report: FieldReportPreset) => void
}

function reportIcon(kind: FieldReportKind) {
  if (kind === 'mark-recorded' || kind === 'position-verified') return <CheckCircle2 size={14} />
  if (kind === 'moving') return <Navigation size={14} />
  if (kind === 'wind-change') return <Wind size={14} />
  if (kind === 'mark-problem') return <AlertTriangle size={14} />
  return <Radio size={14} />
}

export function FieldReportComposer({ assignment, onSelect }: FieldReportComposerProps) {
  const reports = buildFieldReportPresets(assignment)

  return (
    <section className="field-report-composer" aria-label="現場クイック報告">
      <header>
        <strong>現場クイック報告</strong>
        <small>選ぶと下書きに入ります・自動送信しません</small>
      </header>
      <div className="field-report-list">
        {reports.map((report) => (
          <button
            type="button"
            className={`priority-${report.priority}`}
            onClick={() => onSelect(report)}
            aria-label={`${report.label}を下書きに追加`}
            key={report.kind}
          >
            {reportIcon(report.kind)}
            <span>{report.label}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
