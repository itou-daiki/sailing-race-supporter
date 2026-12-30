import { LocateFixed, MapPin, Navigation, Trash2, X } from 'lucide-react'
import type { CourseMark } from '../domain'
import { distanceMetres, formatMarkOffset } from '../course'
import { formatTrueBearing } from '../../shared/trueBearing'
import { formatPositionDecimalMinutes, formatPositionDegreesMinutesSeconds } from '../coordinateEntry'

interface PreEventMarkNavigationPanelProps {
  mark: CourseMark
  committeeBoat?: CourseMark
  outdated?: boolean
  navigationActive: boolean
  navigationDistanceMetres?: number
  currentPositionAccuracy?: number
  fixAgeSeconds?: number
  bearing?: number
  hasCurrentPosition: boolean
  locationError?: string
  temporary?: boolean
  readOnly?: boolean
  onClose: () => void
  onToggleNavigation: () => void
  onRecordMark: () => void
  onClearRecordedMark: () => void
}

export function PreEventMarkNavigationPanel({
  mark,
  committeeBoat,
  outdated,
  navigationActive,
  navigationDistanceMetres,
  currentPositionAccuracy,
  fixAgeSeconds,
  bearing,
  hasCurrentPosition,
  locationError,
  temporary,
  readOnly,
  onClose,
  onToggleNavigation,
  onRecordMark,
  onClearRecordedMark,
}: PreEventMarkNavigationPanelProps) {
  const position = mark.actual ?? mark.target
  const origin = committeeBoat?.actual ?? committeeBoat?.target
  const offset = origin && formatMarkOffset(origin, position)

  return (
    <section className={`pre-event-mark-panel ${navigationActive ? 'is-navigating' : ''}`} tabIndex={-1} aria-label={`${mark.shortLabel}の座標と案内`}>
      <header>
        <span className="pre-event-mark-panel__code"><MapPin size={16} /><b>{mark.shortLabel}</b></span>
        <span className="pre-event-mark-panel__title">
          <strong>{navigationActive ? `${mark.shortLabel}へ案内中` : mark.label}</strong>
          <small>{mark.actual ? '記録済みのマーク位置' : '設定した予定位置'}</small>
        </span>
        <button type="button" aria-label="マーク詳細を閉じる" onClick={onClose}><X size={17} /></button>
      </header>

      {origin && mark.id !== committeeBoat?.id && !navigationActive && (
        <div className="pre-event-mark-panel__reference" role="group" aria-label="本部船からの照合">
          <strong>本部船 RC（{committeeBoat?.actual ? '記録' : '予定'}）→ {mark.shortLabel}</strong>
          <b>{offset && origin ? <>真方位 {offset.bearing} ／ {offset.distance} <small>（{(distanceMetres(origin, position) / 1852).toFixed(3)} NM）</small></> : '0 m'}</b>
          <span>RC {formatPositionDecimalMinutes(origin)}</span>
        </div>
      )}

      {navigationActive && (
        <div className="pre-event-mark-panel__navigation" role="status">
          <Navigation size={19} />
          <span>
            <small>{bearing !== undefined ? `現在地から ${formatTrueBearing(bearing, { padInteger: 3 })}` : hasCurrentPosition && fixAgeSeconds !== undefined ? 'GPS誤差の範囲内' : 'このマークまで'}</small>
            <strong>{navigationDistanceMetres === undefined ? locationError ? '現在地を取得できません' : '現在地を取得中' : `あと ${Math.round(navigationDistanceMetres).toLocaleString('ja-JP')} m`}</strong>
          </span>
          {currentPositionAccuracy !== undefined && <small>GPS ±{Math.round(currentPositionAccuracy)}m{fixAgeSeconds !== undefined && <><br />{fixAgeSeconds > 5 && '遅延・'}{fixAgeSeconds}秒前</>}</small>}
        </div>
      )}

      {navigationActive && !hasCurrentPosition && (
        <small role="status" className="pre-event-mark-panel__location-help">{locationError || '位置情報を許可すると、現在地からの残り距離を表示します。'}</small>
      )}

      <div className="pre-event-mark-panel__actions">
        <button type="button" disabled={outdated} className={navigationActive ? 'is-active' : ''} onClick={onToggleNavigation}>
          <Navigation size={16} />{outdated ? '旧版のため案内停止' : navigationActive ? '案内を終了' : readOnly ? '本部と照合済み・案内開始' : 'ここに行く'}
        </button>
        {!readOnly && <button type="button" disabled={!hasCurrentPosition} onClick={onRecordMark}>
          <LocateFixed size={16} />現在地で打つ
        </button>}
        {!readOnly && mark.actual && (
          <button type="button" className="is-danger" aria-label={temporary ? '共有コースの記録座標を削除' : '端末内の記録座標を削除'} onClick={onClearRecordedMark}>
            <Trash2 size={16} />
          </button>
        )}
      </div>

      {!readOnly && !navigationActive && <small className="pre-event-mark-panel__location-help">「ここに行く」でGPSを使って案内・記録できます。</small>}
      <p className="pre-event-mark-panel__coordinates">
        <strong>{formatPositionDecimalMinutes(position)}</strong>
        <small>ハンディGPS形式・度＋小数分（WGS 84）</small>
        <span>{formatPositionDegreesMinutesSeconds(position)}</span>
        <small>度・分・秒</small>
      </p>
    </section>
  )
}
