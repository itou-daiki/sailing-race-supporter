import { fixError, planningFix, type PlanningFix } from '../planningGps'
import { placeMarkLabels } from '../markLayout'
import { plannedLegLabel } from '../../shared/geo'
import {
  AlertTriangle,
  Anchor,
  BadgeCheck,
  CircleCheckBig,
  CloudOff,
  Crosshair,
  ChevronDown,
  LocateFixed,
  MapPin,
  MousePointer2,
  Navigation,
  PencilLine,
  Radio,
  ShieldCheck,
  Timer,
  Waves,
  Wind,
  X,
} from 'lucide-react'
import maplibregl, { type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl'
import { useEffect, useMemo, useRef, useState } from 'react'
import { bearingDegrees, distanceMetres, estimateEtaSeconds, formatDistance, headingDifferenceDegrees } from '../course'
import type { CommitteeBoat, CourseMark, CurrentObservation, LeadingPassageVisit, LngLat, WindObservation } from '../domain'
import { buildCourseFeatures, findGatePairs } from '../mapCourseFeatures'
import { passageVisitKey } from '../passages'
import {
  decimalMinuteTailParts,
  decimalTailParts,
  formatPositionDecimalMinutes,
  positionFromDecimalMinuteTails,
  positionFromDecimalTails,
  positionFromFullDecimal,
  type CoordinateEntryMode,
} from '../coordinateEntry'
import { formatTrueBearing } from '../../shared/trueBearing'
import { GSI_MAP_STYLE } from '../mapStyle'
import { assignWindReadingsToMarks, formatWindSpeedDual } from '../markWind'
import { assessCoastClearance, type CoastClearanceAssessment } from '../coastClearance'

interface MapViewProps {
  marks: readonly CourseMark[]
  boats: readonly CommitteeBoat[]
  wind?: WindObservation
  current?: CurrentObservation
  selectedMarkId?: string
  onSelectMark: (markId?: string) => void
  canShareLocation: boolean
  onUseCurrentLocation: (fix?: PlanningFix, motion?: { speedKnots?: number; courseDegrees?: number }) => void
  onRecordDrop: (markId: string) => void
  onRecordManualPosition: (
    markId: string,
    position: LngLat,
    metadata: { entryMode: CoordinateEntryMode; accuracyMetres?: number; note?: string },
  ) => void
  onRecordConfirmation: (markId: string) => void
  onRecordRecovery: (markId: string) => void
  onRecordLeadingPassage: (markId: string) => void
  onAdoptLeadingPassage: (markId: string, observationId: string) => void
  leadingPassages: Readonly<Record<string, LeadingPassageVisit>>
  raceId: string
  raceAreaName?: string
  raceAreaCenter?: LngLat
  courseRevision?: number
  courseCode: string
  courseName: string
  courseRoute: readonly string[]
  canChangeCourse: boolean
  onOpenCourseSettings: () => void
  canRecordWind: boolean
  windTargetLabel: string
  onOpenWindEntry: () => void
  markWinds: readonly WindObservation[]
  locked: boolean
  canVerifyMarks: boolean
  manageableMarkIds: readonly string[]
  canEditFinalizedPosition: boolean
  canPlaceMarksFreely: boolean
  passageLocked: boolean
  canAdoptLeadingPassage: boolean
}

const DATUM_CONFIRMATION_ERROR = 'ハンディGPSの測地系がWGS 84であることを確認してください'

function markStatusLabel(status: CourseMark['status']): string {
  if (status === 'confirmed') return '確認済'
  if (status === 'deployed') return '投下済'
  if (status === 'recovered') return '回収済'
  if (status === 'planned') return '計画中'
  return '移動中'
}

function formatEta(seconds: number | undefined): string {
  if (seconds === undefined) return 'ETA —（0.5kt未満）'
  const minutes = Math.max(1, Math.ceil(seconds / 60))
  return minutes < 60 ? `ETA 約${minutes}分` : `ETA 約${Math.floor(minutes / 60)}時間${minutes % 60}分`
}

function observationAgeSeconds(observedAt: string, now: number): number {
  return Math.max(0, Math.round((now - Date.parse(observedAt)) / 1_000))
}

function freshnessLabel(seconds: number): string {
  if (!Number.isFinite(seconds)) return '時刻不明'
  if (seconds < 60) return `${seconds}秒前`
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}分前`
  return `${Math.floor(seconds / 3_600)}時間前`
}

function fitMapToRace(map: MapLibreMap, marks: readonly CourseMark[], raceAreaCenter?: LngLat): void {
  if (!marks.length) {
    if (raceAreaCenter) map.jumpTo({ center: [...raceAreaCenter], zoom: 13.5 })
    return
  }
  const bounds = new maplibregl.LngLatBounds()
  marks.forEach((mark) => bounds.extend([...(mark.actual ?? mark.target)]))
  const northEast = bounds.getNorthEast()
  const southWest = bounds.getSouthWest()
  if (northEast.lng === southWest.lng && northEast.lat === southWest.lat) {
    map.jumpTo({ center: [...(marks[0].actual ?? marks[0].target)], zoom: 15 })
    return
  }
  const { clientWidth, clientHeight } = map.getContainer()
  const mobile = clientWidth <= 520
  const top = Math.min(136, Math.round(clientHeight * 0.36))
  const bottom = Math.min(mobile ? 142 : 175, Math.round(clientHeight * 0.34))
  map.fitBounds(bounds, {
    padding: { top, right: Math.min(104, clientWidth / 4), bottom, left: Math.min(76, clientWidth / 5) },
    maxZoom: 15,
    duration: 0,
  })
}

function arrangeLabels(map: MapLibreMap, markers: maplibregl.Marker[]) {
  const canvas = map.getContainer()
  const bounds = canvas.getBoundingClientRect()
  const column = canvas.closest('.map-column') ?? canvas.parentElement
  const controls = column?.querySelectorAll(
    '.map-topbar, .map-legend, .map-actions, .map-mark-strip, .maplibregl-ctrl, .map-basemap-status, .course-advisor',
  )
  const reserved = Array.from(controls ?? []).flatMap((element) => {
    const rect = element.getBoundingClientRect()
    if (!rect.width || !rect.height) return []
    return [{ left: rect.left - bounds.left, top: rect.top - bounds.top,
      right: rect.right - bounds.left, bottom: rect.bottom - bounds.top }]
  })
  const anchors = markers.map((marker) => {
    const { x, y } = map.project(marker.getLngLat())
    const { offsetWidth: width, offsetHeight: height } = marker.getElement()
    return { x, y, width, height, fixed: false }
  })
  const offsets = placeMarkLabels(anchors, canvas.clientWidth, canvas.clientHeight, reserved)
  markers.forEach((marker, i) => {
    const [dx, dy] = offsets[i]
    marker.setOffset([dx, dy])
    const line = marker.getElement().querySelector('i')!
    const distance = Math.hypot(dx, dy)
    line.hidden = !distance
    if (!distance) return
    const edge = Math.min(anchors[i].width / Math.abs(dx), anchors[i].height / Math.abs(dy)) / 2
    line.style.width = `${Math.max(0, distance * (1 - edge))}px`
    line.style.transform = `translate(${-dx}px, ${-dy}px) rotate(${Math.atan2(dy, dx)}rad)`
  })
}

export function MapView({
  marks,
  boats,
  wind,
  current,
  selectedMarkId,
  onSelectMark,
  canShareLocation,
  onUseCurrentLocation,
  onRecordDrop,
  onRecordManualPosition,
  onRecordConfirmation,
  onRecordRecovery,
  onRecordLeadingPassage,
  onAdoptLeadingPassage,
  leadingPassages,
  raceId,
  courseRevision,
  raceAreaName,
  raceAreaCenter,
  courseCode,
  courseName,
  courseRoute,
  canChangeCourse,
  onOpenCourseSettings,
  canRecordWind,
  windTargetLabel,
  onOpenWindEntry,
  markWinds,
  locked,
  canVerifyMarks,
  manageableMarkIds,
  canEditFinalizedPosition,
  canPlaceMarksFreely,
  passageLocked,
  canAdoptLeadingPassage,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const boatMarkerRefs = useRef<maplibregl.Marker[]>([])
  const markLabelRefs = useRef<maplibregl.Marker[]>([])
  const placementPreviewRef = useRef<maplibregl.Marker | null>(null)
  const watchRef = useRef<number | undefined>(undefined)
  const manualEditorRef = useRef<HTMLFormElement>(null)
  const watchGeneration = useRef(0)
  const [mapReady, setMapReady] = useState(false)
  const [basemapUnavailable, setBasemapUnavailable] = useState(false)
  const [locationError, setLocationError] = useState<string>()
  const [trackingRace, setTrackingRace] = useState<string>()
  const tracking = trackingRace === raceId && canShareLocation
  const [expandedMarkId, setExpandedMarkId] = useState<string>()
  const [manualEditorMarkId, setManualEditorMarkId] = useState<string>()
  const [manualEntryMode, setManualEntryMode] = useState<CoordinateEntryMode>('dmm-tail-4')
  const [manualLatitude, setManualLatitude] = useState('')
  const [manualLongitude, setManualLongitude] = useState('')
  const [manualAccuracy, setManualAccuracy] = useState('')
  const [manualNote, setManualNote] = useState('ハンディGPSから転記')
  const [manualDifferenceConfirmed, setManualDifferenceConfirmed] = useState(false)
  const [manualDatumConfirmed, setManualDatumConfirmed] = useState(false)
  const [manualEntryError, setManualEntryError] = useState<string>()
  const [freshnessNow, setFreshnessNow] = useState(() => Date.now())
  const [mapPlacementMarkId, setMapPlacementMarkId] = useState<string>()
  const [pendingMapPosition, setPendingMapPosition] = useState<LngLat>()
  const features = useMemo(() => buildCourseFeatures(marks, courseRoute), [courseRoute, marks])
  const coastPath = useMemo(() => {
    const feature = features.course.features[0]
    return feature?.geometry.coordinates.map((coordinate) => [coordinate[0], coordinate[1]] as LngLat) ?? []
  }, [features.course.features])
  const coastAdditionalPoints = useMemo(
    () => features.points.features.map((feature) => [feature.geometry.coordinates[0], feature.geometry.coordinates[1]] as LngLat),
    [features.points.features],
  )
  const coastPathKey = useMemo(
    () => [...coastPath, ...coastAdditionalPoints].map((position) => position.join(',')).join('|'),
    [coastAdditionalPoints, coastPath],
  )
  const [coastCheck, setCoastCheck] = useState<{ pathKey: string; assessment: CoastClearanceAssessment }>({
    pathKey: '',
    assessment: { status: 'unavailable' },
  })
  const coastRequestRef = useRef(0)
  const coastClearance: CoastClearanceAssessment | { status: 'checking' } = coastCheck.pathKey === coastPathKey
    ? coastCheck.assessment
    : { status: 'checking' }
  const markWindReadings = useMemo(() => assignWindReadingsToMarks(marks, markWinds), [markWinds, marks])
  const initialFeaturesRef = useRef(features)
  const initialCenterRef = useRef<LngLat>(raceAreaCenter ?? marks[0]?.actual ?? marks[0]?.target ?? [131.5221959, 33.2786648])
  const selectedMark = marks.find((mark) => mark.id === selectedMarkId)
  const reference = marks.find((mark) => mark.label === 'シグナルボート')?.target
  const selectedMarkPosition = selectedMark ? selectedMark.actual ?? selectedMark.target : undefined
  // A tail entry inherits the leading digits of the selected position.
  // A new fix or revision must not silently replace those digits mid-edit.
  const editKey = JSON.stringify([raceId, courseRevision, selectedMark?.id, selectedMark?.target, selectedMark?.actual])
  const [editingPosition, setEditingPosition] = useState(editKey)
  if (editingPosition !== editKey) {
    setEditingPosition(editKey)
    setManualEditorMarkId(undefined)
    setMapPlacementMarkId(undefined)
    setPendingMapPosition(undefined)
  }
  const mapPlacementMode = Boolean(selectedMark && mapPlacementMarkId === selectedMark.id)
  const selectedIsStartEndpoint = selectedMark?.label === 'スタート・ピン' || selectedMark?.label === 'シグナルボート'
  const markDetailsExpanded = Boolean(selectedMarkId && expandedMarkId === selectedMarkId)
  const canManageSelectedMark = Boolean(selectedMark && manageableMarkIds.includes(selectedMark.id))
  const selfBoat = boats.find((boat) => boat.isSelf)
  const selectedPassage = selectedMark ? leadingPassages[passageVisitKey(raceId, selectedMark.id, 1)] : undefined
  const selectedPassageObservations = selectedPassage?.observations.filter((observation) => observation.status === 'active') ?? []
  const selectedAdoptedPassage = selectedPassageObservations.find((observation) => observation.id === selectedPassage?.adoptedObservationId)
  const selectedDestination = selectedMark?.actual ?? selectedMark?.target
  const manualReference = selectedMark?.actual ?? selectedMark?.target
  const selectedDistance = selfBoat && selectedDestination ? distanceMetres(selfBoat.position, selectedDestination) : undefined
  const withinAccuracy = selectedDistance !== undefined && selectedDistance <= (selfBoat?.accuracyMetres ?? 0)
  const selectedBearing = selfBoat && selectedDestination && !withinAccuracy ? bearingDegrees(selfBoat.position, selectedDestination) : undefined
  const headingDifference = selfBoat?.courseDegrees !== undefined && selectedBearing !== undefined
    ? headingDifferenceDegrees(selfBoat.courseDegrees, selectedBearing)
    : undefined
  const selectedEta = selfBoat && selectedDistance !== undefined ? estimateEtaSeconds(selectedDistance, selfBoat.speedKnots) : undefined
  const selectedGate = selectedMark ? findGatePairs(marks).find((gate) => gate.starboard.id === selectedMark.id || gate.port.id === selectedMark.id) : undefined
  const selectedWindReading = selectedMark ? markWindReadings.get(selectedMark.id) : undefined
  const selectedWindBoat = selectedWindReading?.observation.committeeBoatId
    ? boats.find((boat) => boat.id === selectedWindReading.observation.committeeBoatId)
    : undefined
  const selectedWindAge = selectedWindReading
    ? observationAgeSeconds(selectedWindReading.observation.observedAt, freshnessNow)
    : undefined
  const windAgeSeconds = wind ? observationAgeSeconds(wind.observedAt, freshnessNow) : 0
  const currentAgeSeconds = current ? observationAgeSeconds(current.observedAt, freshnessNow) : 0
  const manualPreview = (() => {
    if (!manualReference) return undefined
    try {
      return manualEntryMode === 'decimal-tail-4'
        ? positionFromDecimalTails(manualReference, manualLatitude, manualLongitude)
        : manualEntryMode === 'dmm-tail-4'
          ? positionFromDecimalMinuteTails(manualReference, manualLatitude, manualLongitude)
          : positionFromFullDecimal(manualLatitude, manualLongitude)
    } catch {
      return undefined
    }
  })()
  const manualTargetDifference = selectedMark && manualPreview
    ? distanceMetres(selectedMark.target, manualPreview)
    : undefined
  const manualDatumError = manualEntryError === DATUM_CONFIRMATION_ERROR
  const verificationDifference = selectedMark?.actual && selectedMark.verificationPosition
    ? distanceMetres(selectedMark.actual, selectedMark.verificationPosition)
    : undefined

  useEffect(() => {
    const interval = window.setInterval(() => setFreshnessNow(Date.now()), 15_000)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    const requestId = ++coastRequestRef.current
    const timer = window.setTimeout(() => {
      void assessCoastClearance(coastPath, 300, fetch, coastAdditionalPoints).then((assessment) => {
        if (coastRequestRef.current === requestId) setCoastCheck({ pathKey: coastPathKey, assessment })
      })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [coastAdditionalPoints, coastPath, coastPathKey])

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: GSI_MAP_STYLE,
      center: [...initialCenterRef.current],
      zoom: 13.4,
      minZoom: 6,
      maxZoom: 18,
      attributionControl: false,
      cooperativeGestures: false,
    })
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right')
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left')
    map.on('error', (event) => {
      const sourceId = 'sourceId' in event ? event.sourceId : undefined
      const message = event.error instanceof Error ? event.error.message : String(event.error ?? '')
      if (sourceId === 'gsi' || message.includes('cyberjapandata.gsi.go.jp')) setBasemapUnavailable(true)
    })
    map.on('sourcedata', (event) => {
      if (event.sourceId === 'gsi' && event.isSourceLoaded) setBasemapUnavailable(false)
    })

    // Keep the map, zoom, selection and all race layers intact on theme changes.
    const updateWater = () => {
      if (!map.getLayer('water-background')) return
      const dark = document.documentElement.dataset.theme === 'dark'
      map.setPaintProperty('water-background', 'background-color', dark ? '#163b52' : '#bfe7fb')
    }
    map.on('load', () => {
      updateWater()
      window.addEventListener('dit-theme-change', updateWater)
      map.addSource('course-points', { type: 'geojson', data: initialFeaturesRef.current.points })
      map.addSource('target-links', { type: 'geojson', data: initialFeaturesRef.current.targetLinks })
      map.addSource('course-route', { type: 'geojson', data: initialFeaturesRef.current.courseSegments })
      map.addSource('gate-lines', { type: 'geojson', data: initialFeaturesRef.current.gates })
      map.addSource('start-line', { type: 'geojson', data: initialFeaturesRef.current.startLine })
      map.addSource('finish-line', { type: 'geojson', data: initialFeaturesRef.current.finishLine })
      map.addSource('leg-labels', { type: 'geojson', data: initialFeaturesRef.current.legLabels })
      map.addSource('turn-labels', { type: 'geojson', data: initialFeaturesRef.current.turnLabels })
      map.addLayer({
        id: 'start-line-casing',
        type: 'line',
        source: 'start-line',
        paint: { 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.95 },
      })
      map.addLayer({
        id: 'start-line-main',
        type: 'line',
        source: 'start-line',
        paint: { 'line-color': '#ff6b00', 'line-width': 5, 'line-opacity': 1 },
      })
      map.addLayer({
        id: 'finish-line-casing',
        type: 'line',
        source: 'finish-line',
        paint: {
          'line-color': '#ffffff',
          'line-width': 8,
          'line-opacity': 0.95,
        },
      })
      map.addLayer({
        id: 'finish-line-main',
        type: 'line',
        source: 'finish-line',
        paint: {
          'line-color': '#13a66b',
          'line-width': 5,
          'line-opacity': 1,
        },
      })
      map.addLayer({
        id: 'gate-width-line',
        type: 'line',
        source: 'gate-lines',
        paint: { 'line-color': '#7b4bb7', 'line-width': 3, 'line-dasharray': [1, 1] },
      })
      map.addLayer({
        id: 'course-route-line',
        type: 'line',
        source: 'course-route',
        paint: {
          'line-color': '#087ee8',
          'line-width': 3,
          'line-opacity': 0.72,
          'line-dasharray': [2, 1.2],
          'line-offset': ['get', 'offset'],
        },
      })
      map.addLayer({
        id: 'course-route-direction',
        type: 'symbol',
        source: 'course-route',
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 95,
          'text-field': '▶',
          'text-size': 12,
          'text-rotation-alignment': 'map',
          'text-keep-upright': false,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
          'text-offset': ['get', 'textOffset'],
        },
        paint: { 'text-color': '#087ee8', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      })
      map.addLayer({
        id: 'leg-distance-label',
        type: 'symbol',
        source: 'leg-labels',
        layout: {
          'text-field': ['step', ['zoom'], ['get', 'compactLabel'], 13.8, ['get', 'label']],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10, 9.5, 14, 11.5],
          'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
          'text-radial-offset': 0.65,
          'text-padding': 6,
          'text-allow-overlap': false,
          'text-ignore-placement': false,
        },
        paint: { 'text-color': '#075f9f', 'text-halo-color': '#ffffff', 'text-halo-width': 3, 'text-halo-blur': 0.5 },
      })
      map.addLayer({
        id: 'turn-angle-label',
        type: 'symbol',
        source: 'turn-labels',
        minzoom: 12.8,
        layout: {
          'text-field': ['get', 'label'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.8, 9.5, 15, 11.5],
          'text-variable-anchor': ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
          'text-radial-offset': 1.25,
          'text-padding': 7,
          'text-allow-overlap': false,
          'text-ignore-placement': false,
        },
        paint: { 'text-color': '#5f36a0', 'text-halo-color': '#ffffff', 'text-halo-width': 3, 'text-halo-blur': 0.5 },
      })
      map.addLayer({
        id: 'gate-center-point',
        type: 'circle',
        source: 'course-points',
        filter: ['==', ['get', 'kind'], 'gate-center'],
        paint: {
          'circle-radius': 5,
          'circle-color': '#7b4bb7',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      })
      map.addLayer({
        id: 'target-delta-line',
        type: 'line',
        source: 'target-links',
        paint: { 'line-color': '#e5522d', 'line-width': 2, 'line-dasharray': [1.5, 1.2] },
      })
      map.addLayer({
        id: 'mark-target-ring',
        type: 'circle',
        source: 'course-points',
        filter: ['==', ['get', 'kind'], 'target'],
        paint: {
          'circle-radius': 9,
          'circle-color': 'rgba(255,255,255,0.3)',
          'circle-stroke-color': '#0b6db7',
          'circle-stroke-width': 2,
          'circle-stroke-opacity': 0.9,
        },
      })
      map.addLayer({
        id: 'mark-actual-point',
        type: 'circle',
        source: 'course-points',
        filter: ['==', ['get', 'kind'], 'actual'],
        paint: {
          'circle-radius': 7,
          'circle-color': '#ff7a1a',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      })
      map.addLayer({
        id: 'mark-verification-point',
        type: 'circle',
        source: 'course-points',
        filter: ['==', ['get', 'kind'], 'verification'],
        paint: {
          'circle-radius': 6,
          'circle-color': '#16a36f',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      })
      map.addLayer({
        id: 'mark-recovery-point',
        type: 'circle',
        source: 'course-points',
        filter: ['==', ['get', 'kind'], 'recovery'],
        paint: {
          'circle-radius': 6,
          'circle-color': '#d6a62d',
          'circle-stroke-color': '#5f4108',
          'circle-stroke-width': 2,
        },
      })
      setMapReady(true)
    })

    return () => {
      boatMarkerRefs.current.forEach((marker) => marker.remove())
      markLabelRefs.current.forEach((marker) => marker.remove())
      placementPreviewRef.current?.remove()
      boatMarkerRefs.current = []
      markLabelRefs.current = []
      placementPreviewRef.current = null
      window.removeEventListener('dit-theme-change', updateWater)
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    ;(map.getSource('course-points') as GeoJSONSource | undefined)?.setData(features.points)
    ;(map.getSource('target-links') as GeoJSONSource | undefined)?.setData(features.targetLinks)
    ;(map.getSource('course-route') as GeoJSONSource | undefined)?.setData(features.courseSegments)
    ;(map.getSource('gate-lines') as GeoJSONSource | undefined)?.setData(features.gates)
    ;(map.getSource('start-line') as GeoJSONSource | undefined)?.setData(features.startLine)
    ;(map.getSource('finish-line') as GeoJSONSource | undefined)?.setData(features.finishLine)
    ;(map.getSource('leg-labels') as GeoJSONSource | undefined)?.setData(features.legLabels)
    ;(map.getSource('turn-labels') as GeoJSONSource | undefined)?.setData(features.turnLabels)
  }, [features, mapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    fitMapToRace(map, marks, raceAreaCenter)
  }, [mapReady, marks, raceAreaCenter, raceId])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return

    boatMarkerRefs.current.forEach((marker) => marker.remove())
    boatMarkerRefs.current = boats.map((boat) => {
      const element = document.createElement('button')
      element.type = 'button'
      element.className = `boat-marker ${boat.isSelf ? 'boat-marker--self' : ''}`
      element.setAttribute('aria-label', `${boat.name} ${boat.assignment}`)
      const direction = document.createElement('span')
      direction.className = boat.courseDegrees === undefined ? 'boat-marker__stationary' : 'boat-marker__arrow'
      direction.textContent = boat.courseDegrees === undefined ? '●' : '▲'
      if (boat.courseDegrees !== undefined) direction.style.transform = `rotate(${boat.courseDegrees}deg)`
      const label = document.createElement('span')
      label.className = 'boat-marker__label'
      label.textContent = boat.assignment
      element.appendChild(direction)
      element.appendChild(label)
      return new maplibregl.Marker({ element, anchor: 'center' })
        .setLngLat([...boat.position])
        .addTo(map)
    })

    return () => {
      boatMarkerRefs.current.forEach((marker) => marker.remove())
      boatMarkerRefs.current = []
    }
  }, [boats, mapReady])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    markLabelRefs.current.forEach((marker) => marker.remove())
    markLabelRefs.current = marks.map((mark) => {
      const reading = markWindReadings.get(mark.id)
      const age = reading ? observationAgeSeconds(reading.observation.observedAt, freshnessNow) : undefined
      const element = document.createElement('button')
      element.type = 'button'
      element.className = `mark-map-label ${mark.actual ? 'is-deployed' : 'is-planned'} ${selectedMarkId === mark.id ? 'is-selected' : ''} ${mark.shortLabel === 'FIN' || mark.shortLabel === 'F' ? 'is-finish' : ''} ${(age ?? 0) > 300 ? 'is-stale' : ''}`
      const boatName = reading?.observation.committeeBoatId
        ? boats.find((boat) => boat.id === reading.observation.committeeBoatId)?.name
        : undefined
      element.setAttribute('aria-label', reading
        ? `${mark.label}、風向${formatTrueBearing(reading.observation.directionDegrees)}、風速${formatWindSpeedDual(reading.observation.speedKnots)}、${boatName ?? reading.observation.source}観測`
        : mark.label)
      element.title = reading
        ? `${boatName ?? reading.observation.source}・${freshnessLabel(age ?? 0)}${reading.association === 'nearest-observation' ? '・最寄り観測' : ''}`
        : mark.label
      const identifier = document.createElement('strong')
      identifier.textContent = mark.shortLabel
      element.appendChild(identifier)
      if (reading) {
        const windLabel = document.createElement('span')
        const bearingLabel = document.createElement('b')
        bearingLabel.textContent = formatTrueBearing(reading.observation.directionDegrees)
        const [knotsLabel, metresPerSecondLabel] = formatWindSpeedDual(reading.observation.speedKnots).split(' / ')
        const speedLabel = document.createElement('small')
        speedLabel.textContent = knotsLabel
        const metricSpeedLabel = document.createElement('small')
        metricSpeedLabel.textContent = metresPerSecondLabel
        windLabel.appendChild(bearingLabel)
        windLabel.appendChild(speedLabel)
        windLabel.appendChild(metricSpeedLabel)
        element.appendChild(windLabel)
      }
      element.addEventListener('click', (event) => {
        event.stopPropagation()
        setMapPlacementMarkId(undefined)
        setPendingMapPosition(undefined)
        onSelectMark(mark.id)
      })
      const line = document.createElement('i')
      line.setAttribute('aria-hidden', 'true')
      element.appendChild(line)
      return new maplibregl.Marker({ element, anchor: 'center' })
        .setLngLat([...(mark.actual ?? mark.target)])
        .addTo(map)
    })
    const arrange = () => arrangeLabels(map, markLabelRefs.current)
    arrange()
    map.on('moveend', arrange)
    map.on('resize', arrange)
    return () => {
      map.off('moveend', arrange)
      map.off('resize', arrange)
      markLabelRefs.current.forEach((marker) => marker.remove())
      markLabelRefs.current = []
    }
  }, [boats, freshnessNow, mapReady, markWindReadings, marks, onSelectMark, selectedMarkId])

  useEffect(() => {
    if (!selectedMark || !mapRef.current) return
    mapRef.current.flyTo({ center: [...(selectedMark.actual ?? selectedMark.target)], zoom: 15.3 })
  }, [selectedMark])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady || !mapPlacementMode || !selectedMark) return
    const canvas = map.getCanvas()
    canvas.classList.add('is-placing-mark')
    return () => {
      canvas.classList.remove('is-placing-mark')
    }
  }, [mapPlacementMode, mapReady, selectedMark])

  useEffect(() => {
    const map = mapRef.current
    placementPreviewRef.current?.remove()
    placementPreviewRef.current = null
    if (!map || !mapReady || !mapPlacementMode || !pendingMapPosition) return
    const placementMark = selectedMark
    if (!placementMark) return
    const element = document.createElement('span')
    element.className = 'map-placement-preview'
    element.setAttribute('aria-label', `${placementMark.shortLabel}を押したままドラッグ`)
    const marker = new maplibregl.Marker({ element, anchor: 'center', draggable: true })
      .setLngLat([...pendingMapPosition])
      .addTo(map)
    marker.on('dragend', () => {
      const next = marker.getLngLat()
      setPendingMapPosition([next.lng, next.lat])
    })
    placementPreviewRef.current = marker
    return () => {
      placementPreviewRef.current?.remove()
      placementPreviewRef.current = null
    }
  }, [mapPlacementMode, mapReady, pendingMapPosition, selectedMark])

  useEffect(() => () => {
    watchGeneration.current++
    setTrackingRace(undefined)
    setLocationError(undefined)
    if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current)
    watchRef.current = undefined
  }, [raceId, canShareLocation])

  const openManualEditor = () => {
    if (!manualReference || !selectedMark) return
    const latitude = decimalMinuteTailParts(manualReference[1], 'latitude')
    const longitude = decimalMinuteTailParts(manualReference[0], 'longitude')
    setManualEntryMode('dmm-tail-4')
    setManualLatitude(latitude.tail)
    setManualLongitude(longitude.tail)
    setManualAccuracy('')
    setManualNote('ハンディGPSから転記')
    setManualDifferenceConfirmed(false)
    setManualDatumConfirmed(false)
    setManualEntryError(undefined)
    setExpandedMarkId(selectedMark.id)
    setManualEditorMarkId(selectedMark.id)
  }

  const confirmMapPlacement = () => {
    if (!selectedMark || !pendingMapPosition) return
    onRecordManualPosition(selectedMark.id, pendingMapPosition, {
      entryMode: 'decimal-full',
      note: '大会ホストが地図上で指定',
    })
    setMapPlacementMarkId(undefined)
    setPendingMapPosition(undefined)
    setExpandedMarkId(undefined)
  }

  const changeManualEntryMode = (mode: CoordinateEntryMode) => {
    if (!manualReference) return
    if (mode === 'dmm-tail-4') {
      setManualLatitude(decimalMinuteTailParts(manualReference[1], 'latitude').tail)
      setManualLongitude(decimalMinuteTailParts(manualReference[0], 'longitude').tail)
    } else if (mode === 'decimal-tail-4') {
      setManualLatitude(decimalTailParts(manualReference[1]).tail)
      setManualLongitude(decimalTailParts(manualReference[0]).tail)
    } else {
      setManualLatitude(manualReference[1].toFixed(6))
      setManualLongitude(manualReference[0].toFixed(6))
    }
    setManualEntryMode(mode)
    setManualDifferenceConfirmed(false)
    setManualEntryError(undefined)
  }

  const submitManualPosition = (event: React.FormEvent) => {
    event.preventDefault()
    if (!selectedMark || !manualReference) return
    if (!manualDatumConfirmed) {
      setManualEntryError(DATUM_CONFIRMATION_ERROR)
      requestAnimationFrame(() => manualEditorRef.current?.scrollTo({ top: 0, behavior: 'smooth' }))
      return
    }
    try {
      const position = manualEntryMode === 'decimal-tail-4'
        ? positionFromDecimalTails(manualReference, manualLatitude, manualLongitude)
        : manualEntryMode === 'dmm-tail-4'
          ? positionFromDecimalMinuteTails(manualReference, manualLatitude, manualLongitude)
          : positionFromFullDecimal(manualLatitude, manualLongitude)
      const accuracyMetres = manualAccuracy.trim() === '' ? undefined : Number(manualAccuracy)
      if (accuracyMetres !== undefined && (!Number.isFinite(accuracyMetres) || accuracyMetres < 0 || accuracyMetres > 10_000)) {
        throw new Error('GPS精度は0〜10,000mで入力してください')
      }
      const difference = distanceMetres(selectedMark.target, position)
      if (difference > 1_000 && !manualDifferenceConfirmed) {
        throw new Error(`計画位置から${Math.round(difference)}m離れています。座標を確認してチェックを入れてください`)
      }
      onRecordManualPosition(selectedMark.id, position, {
        entryMode: manualEntryMode,
        accuracyMetres,
        note: manualNote.trim() || undefined,
      })
      setManualEditorMarkId(undefined)
      setExpandedMarkId(undefined)
      setManualEntryError(undefined)
    } catch (reason) {
      setManualEntryError(reason instanceof Error ? reason.message : '座標を確認してください')
      requestAnimationFrame(() => manualEditorRef.current?.scrollTo({
        top: manualEditorRef.current.scrollHeight,
        behavior: 'smooth',
      }))
    }
  }

  const fitCourse = () => {
    const map = mapRef.current
    if (!map || marks.length === 0) return
    const bounds = new maplibregl.LngLatBounds()
    marks.forEach((mark) => {
      bounds.extend([...mark.target])
      if (mark.actual) bounds.extend([...mark.actual])
    })
    boats.forEach((boat) => bounds.extend([...boat.position]))
    map.fitBounds(bounds, { padding: 54, maxZoom: 15 })
  }

  const locate = () => {
    const generation = ++watchGeneration.current
    const stop = (error?: string) => {
      if (generation !== watchGeneration.current) return
      watchGeneration.current++
      if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current)
      watchRef.current = undefined
      setTrackingRace(undefined)
      setLocationError(error)
      onUseCurrentLocation()
    }
    if (watchRef.current != null) return stop()
    if (!navigator.geolocation) return stop('この端末では位置情報を利用できません')
    let latest = -Infinity
    let centered = false
    setTrackingRace(raceId)
    setLocationError(undefined)
    try {
      watchRef.current = navigator.geolocation.watchPosition(
        (position) => {
          if (watchGeneration.current !== generation || position.timestamp < latest) return
          const fix = planningFix(position)
          const error = fix ? fixError(fix) : '位置を確認できません'
          if (fix) latest = fix.timestamp
          setLocationError(error)
          if (!fix || error) return onUseCurrentLocation()
          onUseCurrentLocation(fix, {
            speedKnots: position.coords.speed == null ? undefined : position.coords.speed * 1.943844,
            courseDegrees: position.coords.heading == null || (position.coords.speed ?? 0) < 0.5 ? undefined : position.coords.heading,
          })
          if (!centered) {
            centered = true
            mapRef.current?.flyTo({ center: [...fix.position], zoom: 15.5 })
          }
        },
        (error) => stop(error.code === 1 ? '位置情報が許可されていません' : '現在地を取得できません。もう一度測位してください'),
        { enableHighAccuracy: true, maximumAge: 5_000, timeout: 12_000 },
      )
    } catch {
      stop('位置情報の設定を確認してください')
    }
  }

  return (
    <section className="map-shell" aria-label="レース海面地図">
      <div ref={containerRef} className="map-canvas" />
      <div className="map-topbar glass-panel">
        <div className="map-topbar__primary">
          <span className="eyebrow"><Radio size={13} /> {raceAreaName ?? 'レース海面'}・LIVE</span>
          <div className="map-course-heading">
            <strong>{courseCode}<span>・{courseName}</span></strong>
            {canChangeCourse
              ? <button type="button" onClick={onOpenCourseSettings}>コースを選ぶ <ChevronDown size={13} /></button>
              : <span>{locked ? '確定済み' : '閲覧中'}</span>}
          </div>
          <small className="map-primary-guidance">①コース選択 → ②スタートライン → ③推奨位置 → ④投下・確認</small>
        </div>
        <div className="map-environment">
          <div className="map-weather">
            <Wind size={17} />
            {wind ? <>
              <span>全体風 <strong>{formatTrueBearing(wind.directionDegrees)}</strong> / {formatWindSpeedDual(wind.speedKnots)}</span>
              <span className={`freshness ${windAgeSeconds > 30 ? 'is-stale' : ''}`}>{windAgeSeconds > 30 ? '古い・' : ''}{freshnessLabel(windAgeSeconds)}</span>
            </> : <span>全体風 未観測</span>}
          </div>
          <div className="map-weather map-current">
            {current ? <>
              <span className="current-direction" style={{ transform: `rotate(${current.directionDegrees}deg)` }} aria-hidden="true">↑</span>
              <span>潮流 <strong>{formatTrueBearing(current.directionDegrees)}</strong> → / {current.speedKnots.toFixed(1)} kt</span>
              <span className={`freshness ${currentAgeSeconds > 30 ? 'is-stale' : ''}`}>{currentAgeSeconds > 30 ? '古い・' : ''}{freshnessLabel(currentAgeSeconds)}</span>
            </> : <span>潮流 未観測</span>}
          </div>
        </div>
      </div>

      <div className="map-actions" aria-label="地図操作">
        <button type="button" className="map-action" onClick={fitCourse}>
          <Crosshair size={18} />
          <span>全体</span>
        </button>
        <button type="button" className={`map-action map-action--primary ${tracking ? 'is-tracking' : ''}`} onClick={locate} disabled={!canShareLocation} title={canShareLocation ? undefined : '位置共有には運営艇の割り当てが必要です'}>
          <LocateFixed size={18} />
          <span>{tracking ? '共有停止' : '位置共有'}</span>
        </button>
        {canRecordWind && <button type="button" className="map-action map-action--wind" onClick={onOpenWindEntry} title={`${windTargetLabel}の風向・風速を記録`}>
          <Wind size={18} />
          <span>風を記録</span>
          <small>{windTargetLabel}</small>
        </button>}
      </div>

      <div className="map-legend glass-panel" aria-label="地図凡例">
        <span><i className="legend-target" /> 計画</span>
        <span><i className="legend-actual" /> 投下地点</span>
        <span><i className="legend-verification" /> 位置確認</span>
        <span><i className="legend-recovery" /> 回収地点</span>
        <span><i className="legend-gate-center" /> ゲート中央</span>
        <span><i className="legend-start-line" /> スタート</span>
        <span><i className="legend-finish-line" /> フィニッシュ</span>
        <span className="map-legend-boats"><Navigation size={13} /> 運営ボート</span>
        <span className={`map-coast-clearance is-${coastClearance.status}`}>
          {coastClearance.status === 'safe' ? <ShieldCheck size={13} /> : <AlertTriangle size={13} />}
          {coastClearance.status === 'safe'
            ? '離岸300m以上'
            : coastClearance.status === 'unsafe' ? `離岸 約${Math.round(coastClearance.minimumMetres)}m・要修正`
              : coastClearance.status === 'unavailable' ? '離岸距離 未確認' : '離岸距離 確認中'}
        </span>
      </div>

      <div key={raceId} className="map-mark-strip" aria-label="マーク一覧">
        {marks.map((mark) => (
          <button
            type="button"
            className={`mark-chip ${selectedMarkId === mark.id ? 'is-selected' : ''}`}
            aria-pressed={selectedMarkId === mark.id}
            key={mark.id}
            onClick={() => {
              setManualEditorMarkId(undefined)
              setExpandedMarkId(undefined)
              setManualEntryError(undefined)
              setMapPlacementMarkId(undefined)
              setPendingMapPosition(undefined)
              onSelectMark(selectedMarkId === mark.id ? undefined : mark.id)
            }}
          >
            <span>{mark.shortLabel}</span>
            <small>{markStatusLabel(mark.status)}</small>
          </button>
        ))}
      </div>

      {selectedMark && !mapPlacementMode && (
        <article className={`selected-mark glass-panel ${markDetailsExpanded ? 'selected-mark--expanded' : ''} ${manualEditorMarkId === selectedMark.id ? 'selected-mark--editing' : ''}`}>
          <div className="selected-mark__icon"><MapPin size={19} /></div>
          <div className="selected-mark__body">
            <span className="eyebrow">
              {selectedMark.label}{courseRevision && `・第${courseRevision}版`}
              {!selfBoat && <b className="fix-pending">{tracking ? '再測位待ち' : '未測位'}</b>}
            </span>
            {reference && <b className="planned-leg">{plannedLegLabel(reference, selectedMark.target)}</b>}
            {selfBoat ? <>
              <strong>自艇 → {selectedMark.actual ? '投下点' : '計画点'} {formatDistance(selectedDistance ?? 0)}</strong>
              <b className="device-bearing">
                {selectedBearing === undefined ? 'GPS誤差の範囲内' : `自艇から ${formatTrueBearing(selectedBearing, { padInteger: 3 })}`}
                {selfBoat.accuracyMetres != null && ` ±${Math.ceil(selfBoat.accuracyMetres)} m`}
              </b>
              {!withinAccuracy && <small className="selected-mark__navigation">{formatEta(selectedEta)}</small>}
              <small className="selected-mark__navigation">
                {selfBoat.courseDegrees === undefined || headingDifference === undefined ? 'COG —' : `COG ${formatTrueBearing(selfBoat.courseDegrees)}・方位差 ${Math.abs(headingDifference) < 1 ? '0°' : `${headingDifference > 0 ? '右' : '左'}${Math.round(Math.abs(headingDifference))}°`}`}
                {selectedMark.actual && `・計画差 ${Math.round(distanceMetres(selectedMark.target, selectedMark.actual))}m`}
              </small>
            </> : <small className="selected-mark__navigation">{tracking ? '有効な現在地なし・再測位待ち' : '現在地未取得・GPS数値の手入力可'}</small>}
            {selectedMarkPosition && <small className="selected-mark__coordinate">{selectedMark.actual ? '投下' : '計画'} {formatPositionDecimalMinutes(selectedMarkPosition)}・WGS 84</small>}
            {verificationDifference !== undefined && <small className="mark-verification-status"><BadgeCheck size={12} /> 別位置観測との差 {verificationDifference.toFixed(1)}m</small>}
            {selectedMark.recoveryPosition && <small className="mark-recovery-status"><Anchor size={12} /> 回収地点 {formatPositionDecimalMinutes(selectedMark.recoveryPosition)}</small>}
            {selectedGate && <small className="gate-metrics">{selectedGate.actual ? '実測' : '計画'}ゲート 幅 {Math.round(distanceMetres(selectedGate.positions[0], selectedGate.positions[1]))}m・方位 {formatTrueBearing(bearingDegrees(selectedGate.positions[0], selectedGate.positions[1]))}・中央 {formatPositionDecimalMinutes(selectedGate.center)}</small>}
            {selectedWindReading && <small className={`mark-wind-status ${(selectedWindAge ?? 0) > 300 ? 'is-stale' : ''}`}>
              <Wind size={12} /> マーク別実測 {formatTrueBearing(selectedWindReading.observation.directionDegrees)}・{formatWindSpeedDual(selectedWindReading.observation.speedKnots)}
              ・{selectedWindBoat?.name ?? selectedWindReading.observation.source}・{freshnessLabel(selectedWindAge ?? 0)}
              {selectedWindReading.association === 'nearest-observation' && '（最寄り観測）'}
            </small>}
            {selectedAdoptedPassage && <small className="passage-recorded">採用 先頭通過 {new Date(selectedAdoptedPassage.passedAt).toLocaleTimeString('ja-JP')}</small>}
            {selectedPassageObservations.length > 0 && (
              <div className="passage-observations" aria-label="先頭通過の観測候補">
                <span className="passage-observations__summary">
                  観測 {selectedPassageObservations.length}件
                  {!selectedAdoptedPassage && '・未採用'}
                  {selectedPassage?.hasConflict && <em><AlertTriangle size={12} /> 差 {(selectedPassage.spreadMilliseconds / 1_000).toFixed(1)}秒</em>}
                </span>
                {selectedPassageObservations.map((observation) => (
                  <span className={`passage-candidate ${observation.id === selectedPassage?.adoptedObservationId ? 'is-adopted' : ''}`} key={observation.id}>
                    <span>
                      <strong>{new Date(observation.passedAt).toLocaleTimeString('ja-JP')}</strong>
                      <small>{observation.recordedBy}{observation.wasOffline ? '・オフライン観測' : ''}</small>
                    </span>
                    {canAdoptLeadingPassage && observation.id !== selectedPassage?.adoptedObservationId && (
                      <button type="button" onClick={() => onAdoptLeadingPassage(selectedMark.id, observation.id)} disabled={passageLocked}>採用</button>
                    )}
                    {observation.id === selectedPassage?.adoptedObservationId && <b>採用済</b>}
                  </span>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className="selected-mark__toggle"
            aria-expanded={markDetailsExpanded}
            onClick={() => {
              setExpandedMarkId(markDetailsExpanded ? undefined : selectedMark.id)
              if (markDetailsExpanded) setManualEditorMarkId(undefined)
            }}
          >
            <span>{markDetailsExpanded ? '地図へ戻る' : selectedIsStartEndpoint ? 'ライン操作' : 'マーク操作'}</span>
            <ChevronDown size={17} />
          </button>
          <div className="selected-mark__actions">
            <button type="button" onClick={() => onRecordDrop(selectedMark.id)} disabled={locked || !selfBoat || !canManageSelectedMark}>
              <CircleCheckBig size={14} /> {selectedIsStartEndpoint
                ? selectedMark.actual ? '現在地へライン位置を更新' : '現在地をライン位置に記録'
                : selectedMark.actual ? '現在地へ再投下' : '現在地を投下地点に記録'}
            </button>
            <button type="button" onClick={openManualEditor} disabled={!canManageSelectedMark || locked && !canEditFinalizedPosition}>
              <PencilLine size={14} /> GPS数値を手入力
            </button>
            {canPlaceMarksFreely && <button
              type="button"
              className="mark-action--map-place"
              onClick={() => {
                setManualEditorMarkId(undefined)
                setExpandedMarkId(undefined)
                setMapPlacementMarkId(selectedMark.id)
                setPendingMapPosition(selectedMark.actual ?? selectedMark.target)
              }}
              disabled={!canManageSelectedMark || locked && !canEditFinalizedPosition}
            >
              <MousePointer2 size={14} /> 地図上でドラッグして配置
            </button>}
            {selectedMark.status === 'deployed' && (
              <button type="button" className="mark-action--verify" onClick={() => onRecordConfirmation(selectedMark.id)} disabled={locked || !selfBoat || !canVerifyMarks}>
                <BadgeCheck size={14} /> 現在地から位置確認
              </button>
            )}
            {selectedMark.label !== 'シグナルボート' && (selectedMark.status === 'deployed' || selectedMark.status === 'confirmed') && (
              <button
                type="button"
                className="mark-action--recover"
                onClick={() => {
                  if (window.confirm(`${selectedMark.label}を回収済みとして記録しますか？`)) onRecordRecovery(selectedMark.id)
                }}
                disabled={locked || !selfBoat || !canManageSelectedMark}
              >
                <Anchor size={14} /> 回収済みにする
              </button>
            )}
            {!selectedIsStartEndpoint && <button type="button" onClick={() => onRecordLeadingPassage(selectedMark.id)} disabled={passageLocked}>
              <Timer size={14} /> {selectedPassageObservations.length ? '別観測を追加' : '先頭通過を記録'}
            </button>}
          </div>
          {manualEditorMarkId === selectedMark.id && manualReference && (
            <form ref={manualEditorRef} className="manual-position-editor" onSubmit={submitManualPosition}>
              <header>
                <span>
                  <strong>{selectedMark.label}{courseRevision && `・第${courseRevision}版`} ハンディGPSの{selectedIsStartEndpoint ? 'ライン位置' : '投下位置'}</strong>
                  <small>{manualEntryMode === 'dmm-tail-4' ? '度＋10進分（DD°MM.mmmm′）' : '10進度（DD.dddddd°）'}・WGS 84</small>
                </span>
                <span className="manual-position-header-actions">
                  <button type="button" onClick={() => setManualEditorMarkId(undefined)}>閉じる</button>
                  <button type="submit" className="manual-position-quick-save">保存</button>
                </span>
              </header>
              <div className="manual-position-modes" aria-label="座標入力方式">
                {([
                  ['dmm-tail-4', 'GPS度分・末尾4桁'],
                  ['decimal-tail-4', '10進度・末尾4桁'],
                  ['decimal-full', '10進度・全桁'],
                ] as const).map(([mode, label]) => (
                  <button key={mode} type="button" aria-pressed={manualEntryMode === mode} onClick={() => changeManualEntryMode(mode)}>
                    {label}
                  </button>
                ))}
              </div>
              <small className="manual-position-guidance">
                末尾4桁では計画位置または直前の投下位置から上位桁を補います。GPS表示の上位桁が異なる場合は「10進度・全桁」を選んでください。
              </small>
              <label className={`manual-position-datum ${manualDatumError ? 'is-error' : ''}`}>
                <input
                  type="checkbox"
                  checked={manualDatumConfirmed}
                  onChange={(event) => {
                    setManualDatumConfirmed(event.target.checked)
                    if (event.target.checked && manualDatumError) setManualEntryError(undefined)
                  }}
                />
                <span>GPS側の測地系をWGS 84に設定済み</span>
                {manualDatumError && <small role="alert">ここを確認してから保存</small>}
              </label>
              <div className="manual-position-fields" onChange={() => setManualDifferenceConfirmed(false)}>
                <label>
                  <span>緯度</span>
                  <span className="coordinate-input">{manualEntryMode === 'dmm-tail-4' && <b>{decimalMinuteTailParts(manualReference[1], 'latitude').prefix}</b>}{manualEntryMode === 'decimal-tail-4' && <b>{decimalTailParts(manualReference[1]).prefix}</b>}<input aria-label="ハンディGPS緯度" inputMode={manualEntryMode === 'decimal-full' ? 'decimal' : 'numeric'} autoComplete="off" value={manualLatitude} maxLength={14} onChange={(event) => setManualLatitude(manualEntryMode === 'decimal-full' ? event.target.value : event.target.value.replace(/\D/gu, '').slice(0, 4))} /></span>
                </label>
                <label>
                  <span>経度</span>
                  <span className="coordinate-input">{manualEntryMode === 'dmm-tail-4' && <b>{decimalMinuteTailParts(manualReference[0], 'longitude').prefix}</b>}{manualEntryMode === 'decimal-tail-4' && <b>{decimalTailParts(manualReference[0]).prefix}</b>}<input aria-label="ハンディGPS経度" inputMode={manualEntryMode === 'decimal-full' ? 'decimal' : 'numeric'} autoComplete="off" value={manualLongitude} maxLength={14} onChange={(event) => setManualLongitude(manualEntryMode === 'decimal-full' ? event.target.value : event.target.value.replace(/\D/gu, '').slice(0, 4))} /></span>
                </label>
                <label><span>GPS表示精度（m・任意）</span><input aria-label="ハンディGPS表示精度" type="number" min="0" max="10000" step="0.1" value={manualAccuracy} onChange={(event) => setManualAccuracy(event.target.value)} /></label>
              </div>
              <label className="manual-position-note"><span>メモ</span><input aria-label="ハンディGPS位置メモ" value={manualNote} maxLength={120} onChange={(event) => setManualNote(event.target.value)} /></label>
              {manualPreview && <small className="manual-position-preview">入力結果 {formatPositionDecimalMinutes(manualPreview)}・計画差 {Math.round(manualTargetDifference ?? 0)}m</small>}
              {(manualTargetDifference ?? 0) > 1_000 && <label className="manual-position-confirm"><input type="checkbox" checked={manualDifferenceConfirmed} onChange={(event) => setManualDifferenceConfirmed(event.target.checked)} /> 計画位置から1km以上離れていることを確認</label>}
              {manualEntryError && !manualDatumError && <small className="manual-position-error" role="alert">{manualEntryError}</small>}
              <button type="submit" className="manual-position-submit">この座標を投下地点として記録</button>
            </form>
          )}
        </article>
      )}

      {mapPlacementMode && selectedMark && (
        <aside className="map-placement-panel glass-panel" role="dialog" aria-label={`${selectedMark.label}の地図配置`}>
          <div>
            <MousePointer2 size={18} />
            <span>
              <strong>{selectedMark.shortLabel}を押したままドラッグ</strong>
              <small>{pendingMapPosition
                ? `${pendingMapPosition[1].toFixed(6)}, ${pendingMapPosition[0].toFixed(6)}・通常の地図タップでは配置は変わりません`
                : '配置位置を準備中です'}</small>
            </span>
          </div>
          <div className="map-placement-panel__actions">
            {pendingMapPosition && <button type="button" className="map-placement-confirm" onClick={confirmMapPlacement}>この地点に配置</button>}
            <button type="button" onClick={() => setPendingMapPosition(selectedMark.actual ?? selectedMark.target)}>元の位置に戻す</button>
            <button type="button" aria-label="地図配置を取り消す" onClick={() => { setMapPlacementMarkId(undefined); setPendingMapPosition(undefined) }}><X size={17} /></button>
          </div>
        </aside>
      )}

      {locationError && <div className="map-error" role="alert">{locationError}</div>}
      {basemapUnavailable && <div className="map-basemap-status" role="status"><CloudOff size={14} /><span><strong>背景地図オフライン</strong><small>コース・マーク・運営ボート表示は継続中</small></span></div>}
      <div className="map-offline-grid" aria-hidden="true" />
      <div className="map-watermark"><Waves size={14} /> 海上運営支援・航海用ではありません</div>
    </section>
  )
}
