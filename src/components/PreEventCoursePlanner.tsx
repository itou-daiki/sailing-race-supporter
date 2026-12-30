import { AlertTriangle, Anchor, Check, CheckCircle2, LocateFixed, LogIn, RotateCcw, Sailboat, Share2, ShieldCheck, Wind, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  CLASS_PROFILES,
  type LngLat,
  type SailingClass,
} from '../domain'
import { bearingDegrees, distanceMetres, estimatedCourseDurationMinutes, firstLegLengthMetresFromTotal, recommendedCourseLength, recommendedStartLine, STANDARD_START_TO_REFERENCE_POINT_METRES, totalLengthMetresFromFirstLeg, type CourseTemplate } from '../course'
import { coursePresetForClass, coursePresetsForClass, normalizeCoursePresetCode, type CoursePresetCode } from '../../shared/coursePresets'
import { DEFAULT_RACE_AREA_CENTER } from '../../shared/defaultRaceArea'
import type { EventCreationPlan } from '../eventClient'
import { formatWindSpeedDual } from '../markWind'
import { RaceHeader, RaceFooter } from './RaceChrome'
import { CoursePreviewMap } from './CoursePreviewMap'
import { buildPreEventCourseMarks } from '../preEventCoursePlan'
import { buildCourseFeatures } from '../mapCourseFeatures'
import { assessCoastClearance, findCoastClearSignalPosition, type CoastClearanceAssessment } from '../coastClearance'
import { buildSharedCourseUrl, sharedCourseFromHash, validPosition, type SharedCoursePayload } from '../courseShare'
import { revisionLabel, useCourseRevision } from '../useCourseRevision'
import { fixError, planningFix, useFixClock, useNavigationFix, type PlanningFix } from '../planningGps'
import { WindComparison } from './WindComparison'
import {
  WORLD_SAILING_TRAPEZOID_FINISH_DISTANCE_METRES,
  finishDistanceMode as inferFinishDistanceMode,
  isValidCustomFinishDistanceMetres,
  metresToNauticalMiles,
  nauticalMilesToMetres,
  supportsTrapezoidFinishDistance,
  type FinishDistanceMode,
} from '../../shared/finishDistance'
import { FinishDistanceControl } from './FinishDistanceControl'
import { PreEventMarkNavigationPanel } from './PreEventMarkNavigationPanel'

const MINIMUM_COAST_CLEARANCE_METRES = 300
const LOCAL_MARK_POSITIONS_KEY = 'srs:pre-event-mark-positions'

function storedMarkPositions(): Record<string, LngLat> {
  if (typeof window === 'undefined') return {}
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LOCAL_MARK_POSITIONS_KEY) ?? '{}') as Record<string, unknown>
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, LngLat] => (
      validPosition(entry[1])
    )))
  } catch {
    return {}
  }
}

function coursePathForMarks(marks: ReturnType<typeof buildPreEventCourseMarks>, route: readonly string[]): LngLat[] {
  const feature = buildCourseFeatures(marks, route).course.features[0]
  return feature?.geometry.coordinates.map((coordinate) => [coordinate[0], coordinate[1]] as LngLat) ?? []
}

function defaultTargetMinutes(className: SailingClass): number {
  return CLASS_PROFILES.find((profile) => profile.className === className)?.targetMinutes ?? 50
}

interface PreEventCoursePlannerProps {
  onIssueEvent: (plan: EventCreationPlan) => void
  onOpenEvents: () => void
}

type NumericField = 'count' | 'direction' | 'speed' | 'minutes'

type DistanceBasis = 'target-time' | 'wind-standard' | 'first-mark-distance'

function subscribeNetwork(update: () => void) {
  window.addEventListener('online', update)
  window.addEventListener('offline', update)
  return () => {
    window.removeEventListener('online', update)
    window.removeEventListener('offline', update)
  }
}

function ReceivedCourseNotice({ course, newer, differentSeries, guiding, feedback }: {
  course: SharedCoursePayload
  newer?: number
  differentSeries: boolean
  guiding: boolean
  feedback: string
}) {
  // Connectivity is only a hint. A static link never checks for updates.
  const online = useSyncExternalStore(subscribeNetwork, () => navigator.onLine, () => true)
  return (
    <div role="status" className="received-course">
      <strong>{online ? '閲覧専用' : 'オフライン'}・{revisionLabel(course.revision)}</strong>
      {differentSeries && <strong className="is-error">前の図と別ID・版番号は比較不可</strong>}
      <strong className={newer ? 'is-error' : 'received-course__notice'}>
        {newer ? `旧版・第${newer}版を受信済み。設置保留`
          : guiding ? '本部と手動照合・自動更新なし'
          : '最新版未確認・本部と照合まで設置保留'}
      </strong>
      {feedback && <span>{feedback}</span>}
    </div>
  )
}

export function PreEventCoursePlanner(props: PreEventCoursePlannerProps) {
  const [hash, setHash] = useState(() => typeof window === 'undefined' ? '' : window.location.hash)
  const [differentSeries, setDifferentSeries] = useState(false)
  const importedCourse = useMemo(() => sharedCourseFromHash(hash), [hash])
  const dirty = useRef(false)
  const trackChanges = useCallback((changed: boolean) => { dirty.current = changed }, [])
  const [reset, setReset] = useState(0)
  useEffect(() => {
    const switchLink = () => {
      const next = window.location.hash
      if (next === hash) return
      if (dirty.current && !window.confirm('未共有の変更を破棄して別のコースを開きますか？')) {
        const url = new URL(window.location.href)
        url.hash = hash
        window.history.replaceState(window.history.state, '', url)
        return
      }
      dirty.current = false
      const incoming = sharedCourseFromHash(next)
      setDifferentSeries(Boolean(importedCourse?.revision && incoming?.revision
        && importedCourse.className === incoming.className && importedCourse.courseCode === incoming.courseCode
        && importedCourse.revision.series !== incoming.revision.series))
      setHash(next)
    }
    window.addEventListener('hashchange', switchLink)
    return () => window.removeEventListener('hashchange', switchLink)
  }, [hash, importedCourse])
  if (!importedCourse && new URLSearchParams(hash.slice(1)).has('course')) {
    return (
      <div className="entry-screen">
        <RaceHeader />
        <main className="invalid-course">
          <h1>共有コースを開けません</h1>
          <p role="alert">リンクが無効です。本部船にURLの再送を依頼してください。</p>
          <a href="/">新しいコースを作る</a>
        </main>
        <RaceFooter />
      </div>
    )
  }
  return <CourseEditor key={hash + ':' + reset} {...props} importedCourse={importedCourse} differentSeries={differentSeries} onDirtyChange={trackChanges} onReset={() => {
    if (!dirty.current || window.confirm('未共有の変更を破棄して元の版に戻りますか？')) setReset(value => value + 1)
  }} />
}

function CourseEditor({ onIssueEvent, onOpenEvents, importedCourse, differentSeries, onDirtyChange, onReset }: PreEventCoursePlannerProps & {
  importedCourse?: SharedCoursePayload
  differentSeries: boolean
  onDirtyChange: (dirty: boolean) => void
  onReset: () => void
}) {
  const [editingCopy, setEditingCopy] = useState(false)
  const readOnly = Boolean(importedCourse) && !editingCopy
  const [sharing, setSharing] = useState(false)
  const importedCourseCode = importedCourse
    ? normalizeCoursePresetCode(importedCourse.className, importedCourse.courseCode)
    : undefined
  const controlsRef = useRef<HTMLElement>(null)
  const [mobileStep, setMobileStep] = useState<'course' | 'position' | 'wind'>('course')
  const [className, setClassName] = useState<SailingClass>(importedCourse?.className ?? '470')
  const [courseCode, setCourseCode] = useState<CoursePresetCode>(importedCourseCode ?? 'O2')
  const [lowerGate, setLowerGate] = useState(importedCourse?.lowerGate ?? true)
  const [finishLineMode, setFinishLineMode] = useState<'separate' | 'shared-rc'>(importedCourse?.finishLineMode ?? 'separate')
  const [finishDistanceSelection, setFinishDistanceSelection] = useState<FinishDistanceMode>(() => (
    inferFinishDistanceMode(importedCourse?.finishDistanceMetres)
  ))
  const [customFinishDistanceNm, setCustomFinishDistanceNm] = useState(() => (
    importedCourse?.finishDistanceMetres
      ? String(metresToNauticalMiles(importedCourse.finishDistanceMetres))
      : '0.15'
  ))
  const [longitude, setLongitude] = useState(String(importedCourse?.signalBoatPosition[0] ?? DEFAULT_RACE_AREA_CENTER.longitude))
  const [latitude, setLatitude] = useState(String(importedCourse?.signalBoatPosition[1] ?? DEFAULT_RACE_AREA_CENTER.latitude))
  const [signalPosition, setSignalCoordinates] = useState<LngLat>(() => [Number(longitude), Number(latitude)])
  const [drafts, setDrafts] = useState<Partial<Record<NumericField, string>>>({})
  const changeNumber = (field: NumericField, input: HTMLInputElement, commit: (value: number) => void) => {
    const { value, valueAsNumber, validity } = input
    const valid = Number.isFinite(valueAsNumber) && validity.valid
    setDrafts((current) => ({ ...current, [field]: valid ? undefined : value }))
    if (valid) commit(valueAsNumber)
  }
  const [windDirection, setWindDirection] = useState(importedCourse?.windDirection ?? 350)
  const [referenceWind, setReferenceWind] = useState(importedCourse?.referenceWindDirection ?? windDirection)
  const [windSpeed, setWindSpeed] = useState(importedCourse?.windSpeed ?? 8)
  const [participantCount, setParticipantCount] = useState(importedCourse?.participantCount ?? 30)
  const [distanceBasis, setDistanceBasis] = useState<DistanceBasis>(importedCourse?.distanceBasis ?? 'target-time')
  const [appliedDistanceBasis, setAppliedDistanceBasis] = useState<DistanceBasis>(importedCourse?.distanceBasis ?? 'target-time')
  const [targetMinutes, setTargetMinutes] = useState(importedCourse?.targetMinutes ?? defaultTargetMinutes(importedCourse?.className ?? '470'))
  const selectedPreset = coursePresetForClass(className, courseCode)
  const customFinishDistanceMetres = nauticalMilesToMetres(Number(customFinishDistanceNm))
  const finishDistanceInputValid = finishDistanceSelection === 'world-sailing-standard'
    || isValidCustomFinishDistanceMetres(customFinishDistanceMetres)
  const selectedFinishDistanceMetres = finishDistanceSelection === 'custom' && finishDistanceInputValid
    ? customFinishDistanceMetres
    : WORLD_SAILING_TRAPEZOID_FINISH_DISTANCE_METRES
  const finishDistanceSupported = finishLineMode === 'separate'
    && supportsTrapezoidFinishDistance(selectedPreset.code, className)
  const finishDistanceMetres = finishDistanceSupported
    ? selectedFinishDistanceMetres
    : undefined
  const standardTargetMinutes = defaultTargetMinutes(className)
  const effectiveTargetMinutes = distanceBasis === 'wind-standard' ? standardTargetMinutes : targetMinutes
  const recommendation = useMemo(
    () => recommendedCourseLength(className, windSpeed, effectiveTargetMinutes, selectedPreset.code as CourseTemplate, finishLineMode, finishDistanceMetres),
    [className, effectiveTargetMinutes, finishDistanceMetres, finishLineMode, selectedPreset.code, windSpeed],
  )
  const [appliedFirstLegMetres, setAppliedFirstLegMetres] = useState(() => (
    importedCourse
      ? firstLegLengthMetresFromTotal(
        importedCourse.targetLengthMetres,
        selectedPreset.code as CourseTemplate,
        className,
        windSpeed,
        finishLineMode,
        finishDistanceMetres,
      )
      : recommendation.firstLegKilometres * 1_000
  ))
  const [firstLegLengthDraftMetres, setFirstLegLengthDraftMetres] = useState(() => String(Math.round(
    importedCourse
      ? firstLegLengthMetresFromTotal(
        importedCourse.targetLengthMetres,
        selectedPreset.code as CourseTemplate,
        className,
        windSpeed,
        finishLineMode,
        finishDistanceMetres,
      )
      : recommendation.firstLegKilometres * 1_000,
  )))
  const [locationError, setLocationError] = useState<string>()
  const [signalFix, setSignalFix] = useState<'pending' | PlanningFix>()
  const signalRequest = useRef(0)
  const cancelSignalFix = useCallback(() => {
    // getCurrentPosition has no cancellation handle. Ignore late callbacks.
    signalRequest.current += 1
    setSignalFix(undefined)
  }, [])
  useEffect(() => () => { signalRequest.current += 1 }, [])
  const [coastCheck, setCoastCheck] = useState<{ pathKey: string; assessment: CoastClearanceAssessment }>({
    pathKey: '',
    assessment: { status: 'unavailable' },
  })
  const [coastRetry, setCoastRetry] = useState(0)
  const [coastAdjustment, setCoastAdjustment] = useState<string>()
  const [relocatingCourse, setRelocatingCourse] = useState(false)
  const [localMarkPositions, setLocalMarkPositions] = useState<Record<string, LngLat>>(() => {
    if (!importedCourse || !importedCourseCode) return storedMarkPositions()
    // Older links also included planned targets. Only retain actual overrides.
    const original = buildPreEventCourseMarks({ ...importedCourse, participantCount })
    return Object.fromEntries(original.flatMap(({ shortLabel, target }) => {
      const recorded = importedCourse.marks[shortLabel]
      if (!recorded || (!importedCourse.revision && distanceMetres(recorded, target) < 0.01)) return []
      return [[`${importedCourseCode}:${shortLabel}`, recorded]]
    }))
  })
  const [selectedMarkId, setSelectedMarkId] = useState<string>()
  const [guidance, setGuidance] = useState<{ markId: string; layout: string }>()
  const [shareResult, setShareResult] = useState<{ layout: string; message: string }>()
  const [storageError, setStorageError] = useState(false)
  const coastRequestRef = useRef(0)
  const longitudeValid = longitude.trim() !== '' && Math.abs(Number(longitude)) <= 180
  const latitudeValid = latitude.trim() !== '' && Math.abs(Number(latitude)) <= 85
  const inputError = drafts.count !== undefined ? '参加艇数は1〜300の整数で入力してください。'
    : !longitudeValid || !latitudeValid ? '経度は±180°、緯度は±85°以内で入力してください。'
    : drafts.direction !== undefined ? '風向は0〜359°の整数で入力してください。'
    : drafts.speed !== undefined ? '風速は1〜40ktで小数第1位まで入力できます。'
    : distanceBasis === 'target-time' && drafts.minutes !== undefined ? '目標時間は15〜180分の整数で入力してください。'
    : finishDistanceSupported && !finishDistanceInputValid ? 'フィニッシュ距離を確認してください。'
    : ''
  const settingsValid = !inputError
  const changeCoordinates = (lng: string, lat: string) => {
    cancelSignalFix()
    setLongitude(lng)
    setLatitude(lat)
    const next: LngLat = [Number(lng), Number(lat)]
    if (lng.trim() && lat.trim() && validPosition(next)) setSignalCoordinates(next)
  }
  const courseLengthMetres = totalLengthMetresFromFirstLeg(
    appliedFirstLegMetres,
    selectedPreset.code as CourseTemplate,
    className,
    windSpeed,
    finishLineMode,
    finishDistanceMetres,
  )
  const plan = useMemo<EventCreationPlan>(() => ({
    className,
    courseCode: selectedPreset.code,
    signalBoatPosition: signalPosition,
    windDirection,
    windSpeed,
    lowerGate,
    finishLineMode,
    finishDistanceMetres,
    targetLengthMetres: Math.max(500, courseLengthMetres),
    targetMinutes: effectiveTargetMinutes,
    participantCount,
  }), [className, courseLengthMetres, effectiveTargetMinutes, finishDistanceMetres, finishLineMode, lowerGate, signalPosition, participantCount, selectedPreset.code, windDirection, windSpeed])
  const startLineRecommendation = useMemo(
    () => recommendedStartLine(className, participantCount, windSpeed),
    [className, participantCount, windSpeed],
  )
  const marks = useMemo(() => buildPreEventCourseMarks(plan).map((mark) => {
    const recorded = localMarkPositions[`${selectedPreset.code}:${mark.shortLabel}`]
    return recorded ? { ...mark, actual: recorded } : mark
  }), [localMarkPositions, plan, selectedPreset.code])
  // The preset describes a gate even when the plan replaces it with one buoy.
  const route = useMemo(() => selectedPreset.route.map(point => {
    const single = point.match(/^(\d+)[SP](?:\/\d*[SP])?$/)?.[1]
    return single && marks.some(mark => mark.shortLabel === single) ? single : point
  }), [marks, selectedPreset.route])
  const comparison = useMemo(() => referenceWind !== windDirection && mobileStep === 'wind' && !marks.some(mark => mark.actual)
    ? { wind: referenceWind, marks: buildPreEventCourseMarks({ ...plan, windDirection: referenceWind }) }
    : undefined, [marks, mobileStep, plan, referenceWind, windDirection])
  const layout = JSON.stringify([plan, referenceWind, distanceBasis, marks.map(mark => mark.actual)])
  const revision = useCourseRevision(importedCourse?.revision, layout)
  const outdated = readOnly && Boolean(revision.newer)
  const coursePath = useMemo(() => coursePathForMarks(marks, route), [marks, route])
  const coastPoints = useMemo(() => marks.flatMap((mark) => mark.actual ? [mark.target, mark.actual] : [mark.target]), [marks])
  const coursePathKey = useMemo(() => JSON.stringify([coursePath, coastPoints]), [coursePath, coastPoints])
  const hasRecordings = marks.some((mark) => mark.actual)
  const coastClearance: CoastClearanceAssessment | { status: 'checking' } = coastCheck.pathKey === coursePathKey
    ? coastCheck.assessment
    : { status: 'checking' }
  const enteredTotalMetres = Math.max(500, courseLengthMetres)
  const plannedFirstLegMetres = firstLegLengthMetresFromTotal(
    enteredTotalMetres,
    selectedPreset.code as CourseTemplate,
    className,
    windSpeed,
    finishLineMode,
    finishDistanceMetres,
  )
  const firstLegLengthDraftValue = Number(firstLegLengthDraftMetres)
  const firstLegLengthDraftValid = firstLegLengthDraftMetres.trim() !== ''
    && Number.isInteger(firstLegLengthDraftValue)
    && firstLegLengthDraftValue >= 250
    && firstLegLengthDraftValue <= 3_000
  const proposedFirstLegMetres = distanceBasis === 'first-mark-distance'
    ? firstLegLengthDraftValid ? firstLegLengthDraftValue : undefined
    : recommendation.firstLegKilometres * 1_000
  const firstLegLengthHasPendingChanges = proposedFirstLegMetres === undefined
    || appliedDistanceBasis !== distanceBasis
    || Math.abs(proposedFirstLegMetres - appliedFirstLegMetres) >= 1
  // A received snapshot uses its encoded distance, not a fresh recommendation.
  const planPending = !settingsValid || !!signalFix || relocatingCourse || (!readOnly && firstLegLengthHasPendingChanges)
  // Mark IDs survive layout changes. A watch must not follow a moved destination
  // or silently resume if the user later restores the previous inputs.
  if (guidance && (planPending || outdated || guidance.layout !== layout)) setGuidance(undefined)
  const navigationMarkId = guidance?.markId
  const selectedMark = marks.find((mark) => mark.id === selectedMarkId)
  const navigationMark = marks.find((mark) => mark.id === navigationMarkId)
  const navigationActive = Boolean(selectedMark && navigationMarkId === selectedMark.id)
  const reading = useNavigationFix(navigationActive ? navigationMarkId : undefined)
  const now = useFixClock(Boolean(reading?.fix || signalFix))
  const signalError = signalFix && signalFix !== 'pending' ? fixError(signalFix, now) : undefined
  const navigationError = reading?.fix ? fixError(reading.fix, now) : reading?.error
  const currentPosition = navigationError ? undefined : reading?.fix?.position
  const navigationDistanceMetres = currentPosition && navigationMark
    ? distanceMetres(currentPosition, navigationMark.actual ?? navigationMark.target)
    : undefined
  const firstLegLengthUsesDefault = !firstLegLengthHasPendingChanges
    && appliedDistanceBasis !== 'first-mark-distance'
  const draftTotalLengthMetres = proposedFirstLegMetres !== undefined
    ? totalLengthMetresFromFirstLeg(
      proposedFirstLegMetres,
      selectedPreset.code as CourseTemplate,
      className,
      windSpeed,
      finishLineMode,
      finishDistanceMetres,
    )
    : undefined
  const estimatedRaceMinutes = estimatedCourseDurationMinutes(
    className,
    windSpeed,
    plannedFirstLegMetres,
    selectedPreset.code as CourseTemplate,
    finishLineMode,
    finishDistanceMetres,
  )
  const draftEstimatedRaceMinutes = proposedFirstLegMetres !== undefined
    ? estimatedCourseDurationMinutes(
      className,
      windSpeed,
      proposedFirstLegMetres,
      selectedPreset.code as CourseTemplate,
      finishLineMode,
      finishDistanceMetres,
    )
    : undefined
  const shareStatus = sharing ? '共有中…' : shareResult?.layout === layout ? shareResult.message : ''
  const [initialLayout] = useState(layout)
  const changed = !readOnly && !revision.current && (Boolean(revision.previous) || initialLayout !== layout)
  useEffect(() => {
    onDirtyChange(!readOnly && (changed || !settingsValid || firstLegLengthHasPendingChanges))
  }, [changed, onDirtyChange, firstLegLengthHasPendingChanges, readOnly, settingsValid])
  const canShareCourse = !sharing && !planPending && !outdated
  const canIssueEvent = !readOnly && canShareCourse && coastClearance.status === 'safe'

  const setRecommendedCourseLength = (nextRecommendation: ReturnType<typeof recommendedCourseLength>) => {
    const nextFirstLegMetres = nextRecommendation.firstLegKilometres * 1_000
    setAppliedFirstLegMetres(nextFirstLegMetres)
    setFirstLegLengthDraftMetres(String(Math.round(nextFirstLegMetres)))
  }

  const returnToMark = () => {
    if (!selectedMark) return
    requestAnimationFrame(() => {
      const controls = controlsRef.current
      if (!controls) return
      controls.scrollTop = 0
      controls.querySelector<HTMLElement>('.pre-event-mark-panel')?.focus({ preventScroll: true })
    })
  }

  const reviewInput = () => {
    const controls = controlsRef.current
    const field = signalFix
      ? controls?.querySelector<HTMLButtonElement>('.signal-fix button')
      : controls?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')
        ?? controls?.querySelector<HTMLElement>('.pre-event-length input, .pre-event-distance-basis [aria-checked="true"]')
    const step = field?.closest('fieldset')?.dataset.mobilePanel
    if (step === 'course' || step === 'wind' || step === 'position') setMobileStep(step)
    requestAnimationFrame(() => {
      field?.focus({ preventScroll: true })
      field?.scrollIntoView?.({ block: 'center' })
    })
  }

  const applyDistanceSetting = () => {
    if (!settingsValid || proposedFirstLegMetres === undefined || draftTotalLengthMetres === undefined) return
    setAppliedDistanceBasis(distanceBasis)
    setAppliedFirstLegMetres(proposedFirstLegMetres)
    setFirstLegLengthDraftMetres(String(Math.round(proposedFirstLegMetres)))
    returnToMark()
  }

  const resetFirstLegLengthToDefault = () => {
    const nextRecommendation = recommendedCourseLength(
      className,
      windSpeed,
      targetMinutes,
      selectedPreset.code as CourseTemplate,
      finishLineMode,
      finishDistanceMetres,
    )
    setDrafts((current) => ({ ...current, minutes: undefined }))
    setDistanceBasis('target-time')
    setAppliedDistanceBasis('target-time')
    setRecommendedCourseLength(nextRecommendation)
  }

  const changeClass = (nextClass: SailingClass) => {
    cancelSignalFix()
    const nextCode = normalizeCoursePresetCode(nextClass, courseCode)
    const preset = coursePresetForClass(nextClass, nextCode)
    setClassName(nextClass)
    setCourseCode(nextCode)
    setLowerGate(preset.route.some((point) => point.includes('S/')))
  }

  const changeCourse = (nextCode: CoursePresetCode) => {
    cancelSignalFix()
    const preset = coursePresetForClass(className, nextCode)
    setCourseCode(nextCode)
    setLowerGate(preset.route.some((point) => point.includes('S/')))
  }

  const changeFinishLineMode = (nextMode: 'separate' | 'shared-rc') => {
    setFinishLineMode(nextMode)
  }

  const changeFinishDistanceSelection = (nextMode: FinishDistanceMode) => {
    setFinishDistanceSelection(nextMode)
  }

  const changeCustomFinishDistance = (nextValue: string) => {
    setCustomFinishDistanceNm(nextValue)
  }

  const changeDistanceBasis = (nextBasis: DistanceBasis) => {
    setDistanceBasis(nextBasis)
  }

  const setSignalPosition = useCallback((position: LngLat) => {
    if (!validPosition(position)) return
    if (localMarkPositions[`${selectedPreset.code}:RC`] && !window.confirm('本部船の記録を削除して、予定位置を変更しますか？')) return
    cancelSignalFix()
    setSignalCoordinates(position)
    setLongitude(position[0].toFixed(7))
    setLatitude(position[1].toFixed(7))
    setLocalMarkPositions((current) => {
      const key = `${selectedPreset.code}:RC`
      if (!current[key]) return current
      const next = { ...current }
      delete next[key]
      return next
    })
    setLocationError(undefined)
  }, [selectedPreset.code, localMarkPositions, cancelSignalFix])

  const useCurrentLocation = () => {
    setLocationError(undefined)
    if (!navigator.geolocation) {
      setLocationError('この端末では位置情報を利用できません。緯度・経度を直接入力してください。')
      return
    }
    const request = ++signalRequest.current
    setSignalFix('pending')
    const fail = (error?: GeolocationPositionError) => {
      if (request !== signalRequest.current) return
      cancelSignalFix()
      setLocationError(error?.code === 1
        ? '位置情報が許可されていません。地図または緯度・経度で位置を指定できます。'
        : '現在地を取得できません。緯度・経度を直接入力してください。')
    }
    try {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (request !== signalRequest.current) return
          const fix = planningFix(position)
          if (!fix) return fail()
          const error = fixError(fix, Date.now())
          if (error) {
            cancelSignalFix()
            setLocationError(error)
            return
          }
          setLocationError(undefined)
          setSignalFix(fix)
        },
        fail,
        { enableHighAccuracy: true, timeout: 12_000 },
      )
    } catch {
      fail()
    }
  }

  const openMobileStep = (step: 'course' | 'position' | 'wind') => {
    if (step !== 'position') cancelSignalFix()
    setGuidance(undefined)
    setSelectedMarkId(undefined)
    setMobileStep(step)
    if (controlsRef.current) controlsRef.current.scrollTop = 0
  }

  const courseGeometryAtSignalPosition = useCallback((signalBoatPosition: LngLat) => {
    const positionedMarks = buildPreEventCourseMarks({ ...plan, signalBoatPosition })
    return {
      path: coursePathForMarks(positionedMarks, selectedPreset.route),
      additionalPoints: positionedMarks.map((mark) => mark.target),
    }
  }, [plan, selectedPreset.route])

  const relocateCourseOffshore = useCallback(async () => {
    if (hasRecordings || !settingsValid || relocatingCourse || firstLegLengthHasPendingChanges) return
    const requestId = coastRequestRef.current
    setRelocatingCourse(true)
    setCoastAdjustment(undefined)
    const result = await findCoastClearSignalPosition(
      signalPosition,
      courseGeometryAtSignalPosition,
      MINIMUM_COAST_CLEARANCE_METRES,
    ).catch(() => undefined)
    setRelocatingCourse(false)
    if (requestId !== coastRequestRef.current) return
    if (!result) {
      setCoastCheck({ pathKey: coursePathKey, assessment: { status: 'unavailable' } })
      return
    }
    if (result.assessment.status === 'safe' && result.movedMetres > 0) {
      setCoastAdjustment(`陸岸から300m以上確保するため、本船予定位置を沖へ約${Math.round(result.movedMetres)}m移動しました。`)
      setSignalPosition(result.position)
      return
    }
    setCoastCheck({ pathKey: coursePathKey, assessment: result.assessment })
  }, [courseGeometryAtSignalPosition, coursePathKey, hasRecordings, firstLegLengthHasPendingChanges, settingsValid, signalPosition, relocatingCourse, setSignalPosition])

  useEffect(() => {
    // Opening a shared layout must never replace this device's recorded positions.
    if (importedCourse) return
    try {
      window.localStorage.setItem(LOCAL_MARK_POSITIONS_KEY, JSON.stringify(localMarkPositions))
    } catch {
      // Private browsers may deny storage. Report the failure after the render.
      window.queueMicrotask(() => setStorageError(true))
    }
  }, [localMarkPositions, importedCourse])

  useEffect(() => {
    if (!shareResult) return
    const timer = window.setTimeout(() => setShareResult(undefined), 5000)
    return () => window.clearTimeout(timer)
  }, [shareResult])

  useEffect(() => {
    const requestId = ++coastRequestRef.current
    if (!settingsValid || firstLegLengthHasPendingChanges) return
    const timer = window.setTimeout(() => {
      void assessCoastClearance(
        coursePath,
        MINIMUM_COAST_CLEARANCE_METRES,
        fetch,
        coastPoints,
      ).then((assessment) => {
        if (coastRequestRef.current === requestId) setCoastCheck({ pathKey: coursePathKey, assessment })
      })
    }, 220)
    return () => window.clearTimeout(timer)
  }, [coursePath, coursePathKey, coastPoints, settingsValid, firstLegLengthHasPendingChanges, coastRetry])

  const showDistanceChange = settingsValid && firstLegLengthHasPendingChanges && !signalFix && !relocatingCourse && proposedFirstLegMetres !== undefined
  const plannerNotice = inputError
    || (signalFix && '本部船の位置は未確定です。')
    || (relocatingCourse && '本部船の位置を補正中です。')
    || (proposedFirstLegMetres === undefined
      ? '距離は250〜3,000 mの整数。図は直前の距離です。'
      : firstLegLengthHasPendingChanges && (selectedMark
        ? '距離は未反映。図は変更前の距離です。'
        : `距離は未反映。「風・長さ」で基準点→1マークを ${Math.round(proposedFirstLegMetres).toLocaleString('ja-JP')} m に変更できます。`))
    || (revision.current && `${revisionLabel(revision.current)}・${shareStatus || '共有用リンク作成済み'}`)
    || (changed && revision.previous && `変更・未共有${shareStatus ? '・' + shareStatus : ''}（変更前 ${revisionLabel(revision.previous)}）`)
    || shareStatus
    || (editingCopy && 'コピーを編集中。元のリンクは変わりません。')
    || (storageError && '端末に保存できません。記録はこの画面でのみ有効です。')
    || (hasRecordings && '記録済みの位置を表示中。共有前に各マークを確認してください。')
    || '現在地を使わず風向と配置を比較できます。'

  const coastClearanceDisplay = !settingsValid || firstLegLengthHasPendingChanges
    ? { status: 'unavailable' as const, label: '設定反映後に離岸距離を確認します' }
    : relocatingCourse
    ? { status: 'checking' as const, label: '300m確保へ沖側に補正中' }
    : coastClearance.status === 'safe'
      ? { status: 'safe' as const, label: '陸岸から300m以上' }
      : coastClearance.status === 'unsafe'
        ? { status: 'unsafe' as const, label: `陸岸まで約${Math.round(coastClearance.minimumMetres)}m` }
        : coastClearance.status === 'unavailable'
          ? { status: 'unavailable' as const, label: '離岸距離を確認できません' }
          : { status: 'checking' as const, label: '陸岸からの距離を確認中' }

  const recordSelectedMarkAtCurrentPosition = () => {
    if (!selectedMark || !currentPosition) {
      setLocationError('現在地を取得してからマークを記録してください。')
      return
    }
    if (readOnly || planPending || !reading?.fix || fixError(reading.fix)) return
    const difference = Math.round(distanceMetres(currentPosition, selectedMark.target))
    if ((selectedMark.actual || difference > 1000) && !window.confirm(
      `${selectedMark.shortLabel}の予定位置から${difference.toLocaleString('ja-JP')} mです。現在地で${selectedMark.actual ? '上書き' : '記録'}しますか？`,
    )) return
    if (fixError(reading.fix)) return
    setLocalMarkPositions((current) => ({
      ...current,
      [`${selectedPreset.code}:${selectedMark.shortLabel}`]: currentPosition,
    }))
  }

  const clearSelectedMarkPosition = () => {
    if (!selectedMark?.actual || !window.confirm(`マーク${selectedMark.shortLabel}の記録を削除しますか？`)) return
    setLocalMarkPositions((current) => {
      const next = { ...current }
      delete next[`${selectedPreset.code}:${selectedMark.shortLabel}`]
      return next
    })
  }

  const shareConfiguredCourse = async () => {
    if (!canShareCourse) return
    const recorded = marks.filter(mark => mark.actual).map(mark => mark.shortLabel)
    const cancelled = () => setShareResult({ layout, message: '今回の共有を取り消しました。' })
    if (recorded.length && !window.confirm(`${recorded.join('・')} の記録座標を含めて共有しますか？\n予定位置と記録位置を確認してください。`)) return cancelled()
    const payload: SharedCoursePayload = readOnly && importedCourse ? importedCourse : {
      version: 1,
      revision: revision.nextRevision(),
      className,
      courseCode: selectedPreset.code,
      signalBoatPosition: plan.signalBoatPosition,
      windDirection,
      referenceWindDirection: referenceWind === windDirection ? undefined : referenceWind,
      windSpeed,
      lowerGate,
      finishLineMode,
      finishDistanceMetres,
      targetLengthMetres: plan.targetLengthMetres,
      targetMinutes: effectiveTargetMinutes,
      participantCount,
      distanceBasis,
      marks: Object.fromEntries(marks.flatMap((mark) => mark.actual ? [[mark.shortLabel, mark.actual]] : [])),
    }
    const url = buildSharedCourseUrl(window.location.href, payload)
    setSharing(true)
    try {
      if (navigator.share) {
        const version = revisionLabel(payload.revision)
        await navigator.share({ title: `${selectedPreset.displayCode} コース設定`, text: `${className}・${selectedPreset.displayCode} 風向 ${windDirection}°T ／ ${version}`, url })
      } else if (navigator.clipboard) await navigator.clipboard.writeText(url)
      else {
        const textarea = document.createElement('textarea')
        textarea.value = url
        textarea.style.position = 'fixed'
        textarea.style.opacity = '0'
        document.body.appendChild(textarea)
        textarea.select()
        try {
          if (!document.execCommand('copy')) throw new Error('Copy failed')
        } finally {
          textarea.remove()
        }
      }
      if (!readOnly && payload.revision) revision.shared(payload.revision)
      setShareResult({ layout, message: typeof navigator.share === 'function' ? '共有操作が完了しました。' : '共有URLをコピーしました。' })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return cancelled()
      setShareResult({ layout, message: '共有できませんでした。もう一度お試しください。' })
    } finally {
      setSharing(false)
    }
  }

  return (
    <div className={`pre-event-shell ${readOnly ? 'is-received' : ''}`}>
      <RaceHeader className="pre-event-header">
        <div className="pre-event-header__actions">
          <button type="button" aria-label="参加・作成済みの大会を開く" onClick={onOpenEvents}><LogIn size={17} />参加・作成済みの大会</button>
          <button type="button" className="share-plan" aria-label="設定コースを共有" disabled={!canShareCourse} onClick={() => void shareConfiguredCourse()}><Share2 size={17} />設定コースを共有</button>
          <button type="button" className="is-primary" aria-label="大会URLを発行" disabled={!canIssueEvent} onClick={() => onIssueEvent(plan)}><Sailboat size={17} />大会URLを発行</button>
        </div>
      </RaceHeader>

      <section className="pre-event-intro">
        {readOnly && importedCourse ? (
          <>
            <ReceivedCourseNotice course={importedCourse} newer={revision.newer} differentSeries={differentSeries} guiding={navigationActive} feedback={shareStatus} />
            <button type="button" onClick={() => {
              setGuidance(undefined)
              setEditingCopy(true)
            }}>コピーを編集</button>
          </>
        ) : (
          <div className="plan-note">
            <strong role="status" className={inputError || proposedFirstLegMetres === undefined ? 'is-error' : ''}>{plannerNotice}</strong>
            <small>共有には本部船とマークの座標を含みます。{!importedCourse && !storageError && '記録した位置はこの端末に保存します。'}</small>
          </div>
        )}
        {editingCopy && <button type="button" onClick={onReset}>元の版に戻る</button>}
      </section>

      <main className={`pre-event-workspace ${navigationMark ? 'is-navigating' : ''}`}>
        <aside ref={controlsRef} className="pre-event-controls" aria-label="コース作成条件">
          <div className="pre-event-mobile-overview" aria-label="現在の設定概要">
            <span><small>艇種・コース</small><strong>{className}・{selectedPreset.displayCode}</strong></span>
            <span><small>風向・風速</small><strong>{String(windDirection).padStart(3, '0')}°T・{windSpeed.toFixed(1)}kt</strong></span>
            <span><small>基準点→1マーク</small><strong>{Math.round(plannedFirstLegMetres).toLocaleString('ja-JP')}m</strong></span>
          </div>

          {selectedMark && planPending && (
            <section className="mark-hold" aria-label={`${selectedMark.shortLabel}の設置保留`}>
              <header>
                <strong><AlertTriangle size={18} />{selectedMark.label}・設置保留</strong>
                <button type="button" aria-label="マーク詳細を閉じる" onClick={() => setSelectedMarkId(undefined)}><X size={18} /></button>
              </header>
              {showDistanceChange ? (
                <div className="mark-hold__distance">
                  <strong>基準点 → 1マーク</strong>
                  <span>現在の図<b>{Math.round(plannedFirstLegMetres).toLocaleString('ja-JP')} m</b></span>
                  <span aria-hidden="true">→</span>
                  <span>未反映の案<b>{Math.round(proposedFirstLegMetres).toLocaleString('ja-JP')} m</b></span>
                </div>
              ) : <p>{relocatingCourse ? '本部船の位置を補正中' : signalFix ? '本部船の位置を確認してください' : '入力を直すと座標と案内を確認できます。'}</p>}
              {!relocatingCourse && <div className="mark-hold__actions">
                <button type="button" onClick={reviewInput}>{signalFix ? '本部船の候補へ' : '入力を直す'}</button>
                {firstLegLengthHasPendingChanges && appliedDistanceBasis === 'first-mark-distance' && distanceBasis === appliedDistanceBasis && (
                  <button type="button" onClick={() => {
                    setFirstLegLengthDraftMetres(String(appliedFirstLegMetres))
                    returnToMark()
                  }}>距離の変更を取り消す</button>
                )}
                {showDistanceChange && (
                  <button type="button" className="mark-hold__apply" onClick={applyDistanceSetting}>この距離を全マークに反映</button>
                )}
              </div>}
            </section>
          )}

          {selectedMark && !planPending && (
            <PreEventMarkNavigationPanel
              mark={selectedMark}
              committeeBoat={marks.find(mark => mark.shortLabel === 'RC')}
              outdated={outdated}
              navigationActive={navigationActive}
              navigationDistanceMetres={navigationActive ? navigationDistanceMetres : undefined}
              currentPositionAccuracy={currentPosition ? reading?.fix?.accuracy : undefined}
              fixAgeSeconds={reading?.fix && Math.max(0, Math.floor((now - reading.fix.timestamp) / 1000))}
              bearing={currentPosition && navigationDistanceMetres !== undefined && navigationDistanceMetres > (reading?.fix?.accuracy ?? 0)
                ? bearingDegrees(currentPosition, selectedMark.actual ?? selectedMark.target) : undefined}
              hasCurrentPosition={Boolean(currentPosition)}
              readOnly={readOnly}
              locationError={navigationError}
              temporary={Boolean(importedCourse)}
              onClose={() => {
                setSelectedMarkId(undefined)
                if (navigationActive) setGuidance(undefined)
              }}
              onToggleNavigation={() => {
                setGuidance(navigationActive ? undefined : { markId: selectedMark.id, layout })
                requestAnimationFrame(() => controlsRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' }))
              }}
              onRecordMark={recordSelectedMarkAtCurrentPosition}
              onClearRecordedMark={clearSelectedMarkPosition}
            />
          )}

          <nav className="pre-event-mobile-tabs" aria-label="設定する項目">
            <button type="button" aria-current={mobileStep === 'course' ? 'step' : undefined} className={mobileStep === 'course' ? 'is-active' : ''} onClick={() => openMobileStep('course')}><b aria-hidden="true">1</b><span><b>コース</b><small>艇種・ゲート</small></span></button>
            <button type="button" aria-current={mobileStep === 'position' ? 'step' : undefined} className={mobileStep === 'position' ? 'is-active' : ''} onClick={() => openMobileStep('position')}><b aria-hidden="true">2</b><span><b>本部船</b><small>位置</small></span></button>
            <button type="button" aria-current={mobileStep === 'wind' ? 'step' : undefined} className={mobileStep === 'wind' ? 'is-active' : ''} onClick={() => openMobileStep('wind')}><b aria-hidden="true">3</b><span><b>風・長さ</b><small>推奨値</small></span></button>
          </nav>

          <fieldset disabled={readOnly} className={`pre-event-step-panel ${mobileStep === 'course' ? 'is-mobile-active' : ''}`} data-mobile-panel="course">
            <header><b>1</b><span><strong>艇種とコース</strong><small>参加艇数からスタートラインを計算</small></span></header>
            <div className="pre-event-field-grid">
              <label><span>艇種</span><select value={className} onChange={(event) => changeClass(event.target.value as SailingClass)}>{CLASS_PROFILES.map((profile) => <option key={profile.className}>{profile.className}</option>)}</select></label>
              <label><span>コース</span><select value={selectedPreset.code} onChange={(event) => changeCourse(event.target.value as CoursePresetCode)}>{coursePresetsForClass(className).map((preset) => <option value={preset.code} key={preset.code}>{preset.displayCode} {preset.name.replace('トラペゾイド・', '')}{preset.recommended ? '（推奨）' : ''}</option>)}</select></label>
              <label><span>参加艇数</span><input aria-label="参加艇数" type="number" min="1" max="300" step="1" inputMode="numeric" aria-invalid={drafts.count !== undefined} value={drafts.count ?? participantCount} onChange={(event) => changeNumber('count', event.target, setParticipantCount)} /></label>
            </div>
            <section className="pre-event-start-line-result" aria-label="推奨スタートライン">
              <span><Anchor size={16} /><strong>推奨スタートライン {startLineRecommendation.metres} m</strong></span>
              <small>{startLineRecommendation.participantCount}艇 × 艇長 {startLineRecommendation.hullLengthMetres.toFixed(2)}m × 係数 {startLineRecommendation.multiplyingFactor.toFixed(1)}{startLineRecommendation.minimumApplied ? '・少数艇用の運用下限30mを適用' : ''}</small>
              <em>{startLineRecommendation.windAllowance === 'standard' ? '標準風' : startLineRecommendation.windAllowance === 'strong' ? '強風余裕を追加' : '強風・荒天想定の余裕を追加'}・最終判断は現場の海況と潮流で調整</em>
            </section>
            <p className="pre-event-course-summary"><strong>{selectedPreset.displayCode}・{selectedPreset.name}</strong><span aria-label="回航順">{route.join(' → ')}</span></p>
            <div className="pre-event-gate" role="radiogroup" aria-label="ゲートマークの有無">
              <span>ゲートマーク</span>
              <button type="button" role="radio" aria-checked={lowerGate} className={lowerGate ? 'is-selected' : ''} onClick={() => setLowerGate(true)}>あり（S・Pの2点）</button>
              <button type="button" role="radio" aria-checked={!lowerGate} className={!lowerGate ? 'is-selected' : ''} onClick={() => setLowerGate(false)}>なし（単一マーク）</button>
            </div>
            <div className="pre-event-gate" role="radiogroup" aria-label="フィニッシュライン方式">
              <span>フィニッシュ</span>
              <button type="button" role="radio" aria-checked={finishLineMode === 'separate'} className={finishLineMode === 'separate' ? 'is-selected' : ''} onClick={() => changeFinishLineMode('separate')}>別に設置（FIN艇＋F）</button>
              <button type="button" role="radio" aria-checked={finishLineMode === 'shared-rc'} className={finishLineMode === 'shared-rc' ? 'is-selected' : ''} onClick={() => changeFinishLineMode('shared-rc')}>本船兼用（RC＋F）</button>
            </div>
            {finishDistanceSupported && (
              <FinishDistanceControl
                mode={finishDistanceSelection}
                customNauticalMiles={customFinishDistanceNm}
                onModeChange={changeFinishDistanceSelection}
                onCustomNauticalMilesChange={changeCustomFinishDistance}
              />
            )}
            <p className="pre-event-course-summary"><strong>{finishLineMode === 'separate' ? '大会向け・独立フィニッシュ' : '練習向け・FIN艇不要'}</strong><span>{finishLineMode === 'separate' ? finishDistanceSupported ? `3マークから約${Math.round(finishDistanceMetres!)} m先にFIN–Fラインを設定します。` : '最終マークから独立したFIN–Fラインを設定します。' : 'RCから風下へFマークを置き、緑のフィニッシュラインを作ります。'}</span></p>
          </fieldset>

          <fieldset disabled={readOnly} className={`pre-event-step-panel ${mobileStep === 'position' ? 'is-mobile-active' : ''}`} data-mobile-panel="position">
            <header><b>2</b><span><strong>本部船の位置</strong><small>風上を向いて右側・スターボード端</small></span></header>
            {signalFix ? (
              <div className="signal-fix">
                <div role="status">
                  {signalFix === 'pending' ? (
                    <strong>現在地を取得中…</strong>
                  ) : (
                    <>
                      <strong>本部船の候補位置（未反映）</strong>
                      <span>経度 {signalFix.position[0].toFixed(7)} ／ 緯度 {signalFix.position[1].toFixed(7)}</span>
                      <span>取得時の精度の目安 ±{Math.ceil(signalFix.accuracy)} m</span>
                      {signalError && <strong className="pre-event-error">{signalError}</strong>}
                    </>
                  )}
                </div>
                <div className="signal-fix-actions">
                  <button type="button" autoFocus onClick={cancelSignalFix}>取り消す</button>
                  {signalFix !== 'pending' && (
                    <button type="button" disabled={Boolean(signalError)} onClick={() => {
                      if (!fixError(signalFix, Date.now())) setSignalPosition(signalFix.position)
                    }}>この位置に変更</button>
                  )}
                </div>
              </div>
            ) : (
              <button type="button" className="pre-event-location" onClick={useCurrentLocation}><LocateFixed size={16} />スマホの現在地を使う</button>
            )}
            <div className="pre-event-field-grid">
              <label><span>経度</span><input aria-label="本部船の経度" type="number" inputMode="decimal" min="-180" max="180" step="any" aria-invalid={!longitudeValid} value={longitude} onChange={(event) => changeCoordinates(event.target.value, latitude)} /></label>
              <label><span>緯度</span><input aria-label="本部船の緯度" type="number" inputMode="decimal" min="-85" max="85" step="any" aria-invalid={!latitudeValid} value={latitude} onChange={(event) => changeCoordinates(longitude, event.target.value)} /></label>
            </div>
            {localMarkPositions[`${selectedPreset.code}:RC`] && <p className="pre-event-error">地図には記録済みの本部船位置を表示しています。予定位置を使うにはRCを選んで記録を削除してください。</p>}
            {locationError && <p className="pre-event-error" role="alert">{locationError}</p>}
            <div className={`pre-event-coast-safety is-${coastClearanceDisplay.status}`} role="status">
              <span>{coastClearanceDisplay.status === 'safe' ? <CheckCircle2 size={17} /> : coastClearanceDisplay.status === 'unsafe' || coastClearanceDisplay.status === 'unavailable' ? <AlertTriangle size={17} /> : <ShieldCheck size={17} />}</span>
              <div><strong>{coastClearanceDisplay.label}</strong><small>国土地理院データで全レグを確認・海図と現場確認は別途必須</small></div>
              {coastClearance.status === 'unavailable' && canShareCourse && (
                <button type="button" onClick={() => {
                  setCoastCheck({ pathKey: '', assessment: { status: 'unavailable' } })
                  setCoastRetry((attempt) => attempt + 1)
                }}>離岸距離を再確認</button>
              )}
              {coastClearance.status === 'unsafe' && hasRecordings && <small>記録位置を確認してください。自動移動は停止中です。</small>}
              {coastClearance.status === 'unsafe' && !hasRecordings && !relocatingCourse && <button type="button" disabled={!canShareCourse} onClick={() => void relocateCourseOffshore()}>沖へ自動移動</button>}
            </div>
            {coastAdjustment && <p className="pre-event-coast-adjustment">{coastAdjustment}</p>}
          </fieldset>

          <fieldset disabled={readOnly} className={`pre-event-step-panel ${mobileStep === 'wind' ? 'is-mobile-active' : ''}`} data-mobile-panel="wind">
            <header><b>3</b><span><strong>風・長さ</strong><small>風が吹いてくる方向・真方位</small></span></header>
            <div className="pre-event-field-grid">
              <label><span>風向（°T）</span><input type="number" min="0" max="359" inputMode="numeric" aria-invalid={drafts.direction !== undefined} value={drafts.direction ?? windDirection} onChange={(event) => changeNumber('direction', event.target, setWindDirection)} /></label>
              <label><span>風速（kt）</span><input type="number" min="1" max="40" step="0.1" inputMode="decimal" aria-invalid={drafts.speed !== undefined} value={drafts.speed ?? windSpeed} onChange={(event) => changeNumber('speed', event.target, setWindSpeed)} /></label>
            </div>
            <label className="pre-event-wind-slider"><span><Wind size={15} />{formatWindSpeedDual(windSpeed)}</span><input type="range" min="1" max="40" step="0.1" value={windSpeed} onChange={(event) => changeNumber('speed', event.target, setWindSpeed)} /></label>
            <WindComparison
              reference={referenceWind}
              plan={plan}
              marks={marks}
              readOnly={readOnly}
              onChange={(wind) => {
                setDrafts(current => ({ ...current, direction: undefined }))
                setWindDirection(wind)
              }}
              onSetReference={() => setReferenceWind(windDirection)}
            />
            <div className="pre-event-gate pre-event-distance-basis" role="radiogroup" aria-label="推奨距離の決め方">
              <span>距離の決め方</span>
              <button type="button" role="radio" aria-checked={distanceBasis === 'target-time'} className={distanceBasis === 'target-time' ? 'is-selected' : ''} onClick={() => changeDistanceBasis('target-time')}>目標時間から</button>
              <button type="button" role="radio" aria-checked={distanceBasis === 'wind-standard'} className={distanceBasis === 'wind-standard' ? 'is-selected' : ''} onClick={() => changeDistanceBasis('wind-standard')}>風速の標準</button>
              <button type="button" role="radio" aria-checked={distanceBasis === 'first-mark-distance'} className={distanceBasis === 'first-mark-distance' ? 'is-selected' : ''} onClick={() => changeDistanceBasis('first-mark-distance')}>1マーク距離を入力</button>
            </div>
            <section className={`pre-event-distance-mode-card is-${distanceBasis}`} aria-label="選択した距離の決め方">
              {distanceBasis === 'target-time' && (
                <>
                  <header><strong>目標時間に合わせる</strong><small>終わらせたい時間から1マーク距離を逆算</small></header>
                  <label className="pre-event-length">
                    <span>目標レース時間（分）</span>
                    <input aria-label="目標レース時間（分）" type="number" min="15" max="180" step="1" inputMode="numeric" aria-invalid={drafts.minutes !== undefined} value={drafts.minutes ?? targetMinutes} onChange={(event) => changeNumber('minutes', event.target, setTargetMinutes)} />
                    <small>{className}・{formatWindSpeedDual(windSpeed)}で計算します</small>
                  </label>
                </>
              )}
              {distanceBasis === 'wind-standard' && (
                <>
                  <header><strong>艇種・風速の標準値を使う</strong><small>迷ったときの初期配置</small></header>
                  <p>{className}の標準目標時間 <b>{standardTargetMinutes}分</b> と、風速 {formatWindSpeedDual(windSpeed)}から算出します。</p>
                </>
              )}
              {distanceBasis === 'first-mark-distance' && (
                <>
                  <header><strong>現場で決めた距離を優先</strong><small>{selectedPreset.code === 'O2' || selectedPreset.code === 'I2' ? 'RP（4マーク相当）→1マーク' : '風下側リファレンスポイント→1マーク'}の上下レグ</small></header>
                  <label className="pre-event-length">
                    <span>1マークまでの距離（m）</span>
                    <input
                      aria-label="1マークまでの距離（m）"
                      type="number"
                      min="250"
                      max="3000"
                      step="1"
                      aria-invalid={!firstLegLengthDraftValid}
                      inputMode="numeric"
                      value={firstLegLengthDraftMetres}
                      onChange={(event) => setFirstLegLengthDraftMetres(event.target.value)}
                    />
                    <small>250〜3,000 mで入力してください</small>
                  </label>
                </>
              )}
              <div className="pre-event-distance-mode-preview">
                <span>{distanceBasis === 'target-time' ? `${targetMinutes}分からの計算案` : distanceBasis === 'wind-standard' ? `${className}・現在の風速による標準案` : '入力距離による計算案'}</span>
                <strong>{proposedFirstLegMetres === undefined ? '入力を確認' : `基準点→1マーク ${Math.round(proposedFirstLegMetres).toLocaleString('ja-JP')}m`}</strong>
                <small>{draftTotalLengthMetres === undefined || draftEstimatedRaceMinutes === undefined
                  ? '有効な値を入力すると、全体の距離と見込み時間を計算します。'
                  : `総航程 約${Math.round(draftTotalLengthMetres).toLocaleString('ja-JP')}m・見込み 約${draftEstimatedRaceMinutes.toFixed(1)}分`}</small>
              </div>
              <div className="pre-event-leg-length-actions">
                <button type="button" className="is-apply" disabled={!settingsValid || proposedFirstLegMetres === undefined} onClick={applyDistanceSetting}><Check size={16} />この設定を全マークに反映</button>
                <button type="button" className="is-reset" disabled={firstLegLengthUsesDefault} onClick={resetFirstLegLengthToDefault}><RotateCcw size={15} />デフォルトに戻す</button>
              </div>
              <p className={proposedFirstLegMetres === undefined ? 'is-error' : firstLegLengthHasPendingChanges ? 'is-pending' : 'is-applied'} aria-live="polite">
                {proposedFirstLegMetres === undefined
                  ? '入力値を確認してください。地図は直前の長さを維持しています。'
                  : firstLegLengthHasPendingChanges
                    ? '未反映です。上の反映ボタンを押すと地図と全マークが更新されます。'
                    : `反映済み：${appliedDistanceBasis === 'target-time' ? '目標時間から' : appliedDistanceBasis === 'wind-standard' ? '風速の標準' : '1マーク距離を入力'}・1マーク ${Math.round(plannedFirstLegMetres).toLocaleString('ja-JP')}m`}
              </p>
            </section>
          </fieldset>

          <section className={`pre-event-result pre-event-step-panel ${mobileStep === 'wind' ? 'is-mobile-active' : ''}`} data-mobile-panel="wind-result">
            <span>現在地図に反映中の設定</span>
            <strong>約{estimatedRaceMinutes.toFixed(1)}分</strong>
            <small>基準点→1マーク {Math.round(plannedFirstLegMetres).toLocaleString('ja-JP')}m・推定総航程 {Math.round(enteredTotalMetres).toLocaleString('ja-JP')}m</small>
            <dl className="pre-event-speed-breakdown" aria-label="推奨距離の計算内訳">
              <div><dt>クローズVMG</dt><dd>{recommendation.legSpeedsKnots.closeHauledVmg.toFixed(1)} kt <small>{Math.round(recommendation.legDistanceShare.closeHauled * 100)}%</small></dd></div>
              <div><dt>リーチ艇速</dt><dd>{recommendation.legSpeedsKnots.reach.toFixed(1)} kt <small>{Math.round(recommendation.legDistanceShare.reach * 100)}%</small></dd></div>
              <div><dt>フリーVMG</dt><dd>{recommendation.legSpeedsKnots.downwindVmg.toFixed(1)} kt <small>{Math.round(recommendation.legDistanceShare.downwind * 100)}%</small></dd></div>
            </dl>
            <p className="pre-event-total-distance"><span>入力を反映した推定総航程</span><b>{Math.round(enteredTotalMetres).toLocaleString('ja-JP')} m</b><small>{(enteredTotalMetres / 1_000).toFixed(2)} km・地図の各レグもmで表示</small></p>
            {(selectedPreset.code === 'O2' || selectedPreset.code === 'I2') && (
              <section className="pre-event-course-dimensions" aria-label="トラペゾイドの設標寸法">
                <header><strong>設標寸法</strong><small>RP（4マーク相当）基準</small></header>
                <dl>
                  <div><dt>1–4</dt><dd>{Math.round(plannedFirstLegMetres).toLocaleString('ja-JP')}m</dd></div>
                  <div><dt>1–2</dt><dd>{Math.round(plannedFirstLegMetres * 0.67).toLocaleString('ja-JP')}m</dd></div>
                  <div><dt>2–3</dt><dd>{Math.round(plannedFirstLegMetres * 0.9).toLocaleString('ja-JP')}m</dd></div>
                  <div><dt>Start–4</dt><dd>{Math.round(STANDARD_START_TO_REFERENCE_POINT_METRES)}m</dd></div>
                  <div><dt>3–Finish</dt><dd>{finishDistanceMetres === undefined ? '本船兼用' : `${Math.round(finishDistanceMetres)}m`}</dd></div>
                </dl>
                <small>実際のStart→1帆走レグは約{Math.round(plannedFirstLegMetres + STANDARD_START_TO_REFERENCE_POINT_METRES).toLocaleString('ja-JP')}mです。</small>
              </section>
            )}
            <button type="button" className="pre-event-share-course" disabled={!canShareCourse} onClick={() => void shareConfiguredCourse()}><Share2 size={18} />この設定コースだけを共有</button>
            <button type="button" disabled={!canIssueEvent} onClick={() => onIssueEvent(plan)}><Sailboat size={18} />この配置を引き継いで大会URLを発行</button>
          </section>
        </aside>

        <CoursePreviewMap
          marks={marks}
          route={route}
          comparison={planPending ? undefined : comparison}
          planPending={planPending}
          locating={mobileStep === 'position'}
          signalBoatPosition={plan.signalBoatPosition}
          windDirection={windDirection}
          windSpeed={windSpeed}
          finishLineMode={finishLineMode}
          coastClearance={coastClearanceDisplay}
          currentPosition={currentPosition}
          selectedMarkId={selectedMarkId}
          navigationMarkId={navigationMarkId}
          onMarkSelect={(mark) => {
            setSelectedMarkId(mark.id)
            if (navigationMarkId && navigationMarkId !== mark.id) setGuidance(undefined)
            requestAnimationFrame(() => controlsRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' }))
          }}
          onSignalBoatPositionChange={readOnly ? undefined : setSignalPosition}
        />
      </main>

      <div className="pre-event-mobile-action">
        <span><small>{className}・{selectedPreset.displayCode}・見込み{estimatedRaceMinutes.toFixed(1)}分</small><strong>1マーク {Math.round(plannedFirstLegMetres).toLocaleString('ja-JP')}m</strong></span>
        {firstLegLengthHasPendingChanges && !readOnly ? (
          <button
            type="button"
            className="pre-event-mobile-action__apply"
            aria-label="変更を全マークに反映"
            disabled={!settingsValid || proposedFirstLegMetres === undefined}
            onClick={applyDistanceSetting}
          >
            <Check size={18} />{proposedFirstLegMetres === undefined ? '入力値を確認' : '変更を全マークに反映'}
          </button>
        ) : (
          <div className="pre-event-mobile-action__buttons">
            <button type="button" className="is-share" aria-label="コースだけを共有" disabled={!canShareCourse} onClick={() => void shareConfiguredCourse()}><Share2 size={18} />コースだけ共有</button>
            <button type="button" className="is-issue" disabled={!canIssueEvent} onClick={() => onIssueEvent(plan)}><Sailboat size={18} />大会URLを発行</button>
          </div>
        )}
      </div>
      <RaceFooter>
        <button type="button" className="open-events" onClick={onOpenEvents}><LogIn size={16} />大会一覧</button>
      </RaceFooter>
    </div>
  )
}
