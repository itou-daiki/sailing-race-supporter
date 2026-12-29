import { formatTrueBearing } from '../../shared/trueBearing'
import { bearingDegrees, distanceMetres } from '../course'
import type { CourseMark, LngLat } from '../domain'
import type { EventCreationPlan } from '../eventClient'
import { buildPreEventCourseMarks } from '../preEventCoursePlan'

function direction(degrees: number) {
  return formatTrueBearing(degrees, { padInteger: 3 })
}

function offsetFrom(from: LngLat, to: LngLat) {
  const metres = distanceMetres(from, to)
  return metres < 0.5 ? undefined : {
    bearing: direction(bearingDegrees(from, to)),
    distance: Math.round(metres).toLocaleString('ja-JP') + ' m',
  }
}

interface WindComparisonProps {
  reference: number
  plan: EventCreationPlan
  marks: CourseMark[]
  onChange: (wind: number) => void
  onSetReference: () => void
  readOnly: boolean
}

export function WindComparison({ reference, plan, marks, onChange, onSetReference, readOnly }: WindComparisonProps) {
  const wind = plan.windDirection
  const baseline = reference === wind ? [] : buildPreEventCourseMarks({ ...plan, windDirection: reference })
  return (
    <>
      {!readOnly && <div className="wind-adjust">
        <button type="button" onClick={() => onChange((wind + 355) % 360)}>−5°</button>
        <button type="button" onClick={onSetReference}>{direction(wind)}を基準にする</button>
        <button type="button" onClick={() => onChange((wind + 5) % 360)}>＋5°</button>
      </div>}
      {reference !== wind && (
        <section className="wind-change" aria-label="風向変更による予定位置の差">
          <strong>風向 {direction(reference)} → {direction(wind)}</strong>
          <p>風向だけを変えたときの旧予定位置からの移動</p>
          <table>
            <thead><tr><th>マーク</th><th>真方位</th><th>距離</th></tr></thead>
            <tbody>
              {marks.map((mark, index) => {
                const move = offsetFrom(baseline[index].target, mark.target)
                return (
                  <tr key={mark.id}>
                    <th scope="row">{mark.shortLabel}{mark.actual && '（記録あり）'}</th>
                    {move ? <><td>{move.bearing}</td><td>{move.distance}</td></> : <td colSpan={2}>移動なし</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {marks.some(mark => mark.actual) && <p>記録済みの位置は動きません。地図では記録位置を表示します。</p>}
          {!readOnly && <button type="button" onClick={() => onChange(reference)}>{direction(reference)}に戻す</button>}
        </section>
      )}
    </>
  )
}
