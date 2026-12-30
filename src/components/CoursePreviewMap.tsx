import L, { type LayerGroup, type Map as LeafletMap, type Marker } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { AlertTriangle, Check, Grid2X2, Map as MapIcon, Move, ShieldCheck } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CourseMark, LngLat } from '../domain'
import { bearingDegrees } from '../course'
import { buildCourseFeatures } from '../mapCourseFeatures'
import { WindCompass } from './WindCompass'
import { formatTrueBearing } from '../../shared/trueBearing'
import { boxesOverlap, labelBox, placeMarkLabels, type LabelBox } from '../markLayout'

interface CoursePreviewMapProps {
  marks: readonly CourseMark[]
  route: readonly string[]
  comparison?: { wind: number; marks: CourseMark[] }
  planPending: boolean
  locating?: boolean
  signalBoatPosition: LngLat
  windDirection: number
  windSpeed: number
  finishLineMode: 'separate' | 'shared-rc'
  coastClearance: { status: 'checking' | 'safe' | 'unsafe' | 'unavailable'; label: string }
  currentPosition?: LngLat
  selectedMarkId?: string
  navigationMarkId?: string
  onMarkSelect: (mark: CourseMark) => void
  onSignalBoatPositionChange?: (position: LngLat) => void
}

function toLatLng(position: readonly number[]): L.LatLngTuple {
  return [position[1], position[0]]
}

function markLayout(map: LeafletMap, marks: readonly CourseMark[], editing: boolean) {
  const canvas = map.getContainer()
  const bounds = canvas.getBoundingClientRect()
  const controls = canvas.parentElement?.querySelectorAll(
    '.pre-event-map__clearance, .pre-event-map__edit-toggle, .pre-event-map__mark-picker, .wind-compass, .chart-mode, .chart-key, .pre-event-map__hint, .leaflet-control',
  )
  const reserved = Array.from(controls ?? []).flatMap(control => {
    const box = control.getBoundingClientRect()
    if (!box.width || !box.height) return []
    return [{
      left: box.left - bounds.left, right: box.right - bounds.left,
      top: box.top - bounds.top, bottom: box.bottom - bounds.top,
    }]
  })
  const anchors = marks.map(mark => {
    const point = map.latLngToContainerPoint(toLatLng(mark.actual ?? mark.target))
    const large = canvas.clientWidth > 520
    const rc = mark.shortLabel === 'RC'
    return {
      x: point.x, y: point.y, fixed: rc && editing,
      width: large && rc ? 64 : large && mark.shortLabel === 'FIN' ? 54 : 44,
      height: large && rc ? 52 : 44,
    }
  })
  const offsets = placeMarkLabels(anchors, canvas.clientWidth, canvas.clientHeight, reserved)
  return { anchors, offsets, occupied: reserved.concat(anchors.map((anchor, i) => labelBox(anchor, offsets[i]))) }
}

function chooseLabelOffset(
  map: LeafletMap,
  position: L.LatLngExpression,
  size: L.PointTuple,
  occupied: LabelBox[],
  alongLeg?: L.PointTuple[],
): L.PointTuple | undefined {
  const point = map.latLngToContainerPoint(position)
  const container = map.getContainer()
  const candidates: L.PointTuple[] = alongLeg ?? [
    [0, -16],
    [0, 16],
    [-42, 0],
    [42, 0],
    [-42, -22],
    [42, -22],
    [-42, 22],
    [42, 22],
    [0, -38],
    [0, 38],
    [-68, -42],
    [68, -42],
    [-68, 42],
    [68, 42],
    [0, -66],
    [0, 66],
  ]
  const boxFor = ([offsetX, offsetY]: L.PointTuple): LabelBox => ({
    left: point.x + offsetX - size[0] / 2,
    top: point.y + offsetY - size[1] / 2,
    right: point.x + offsetX + size[0] / 2,
    bottom: point.y + offsetY + size[1] / 2,
  })
  const inViewport = (box: LabelBox) => (
    box.left >= 4
    && box.top >= 4
    && box.right <= container.clientWidth - 4
    && box.bottom <= container.clientHeight - 4
  )
  const chosen = candidates.find((candidate) => {
    const box = boxFor(candidate)
    return inViewport(box) && occupied.every((other) => !boxesOverlap(box, other))
  })
  if (!chosen) return
  occupied.push(boxFor(chosen))
  return chosen
}

function textIcon(className: string, text: string, size: L.PointTuple = [120, 28], offset: L.PointTuple = [0, 0]): L.DivIcon {
  const element = document.createElement('span')
  element.textContent = text
  return L.divIcon({
    className,
    html: element,
    iconSize: size,
    iconAnchor: [size[0] / 2 - offset[0], size[1] / 2 - offset[1]],
  })
}

function offsetLine(map: LeafletMap, coordinates: readonly number[][], offset: number): L.LatLng[] {
  const positions = coordinates.map((coordinate) => L.latLng(toLatLng(coordinate)))
  if (!offset || positions.length < 2) return positions
  const start = map.latLngToLayerPoint(positions[0])
  const end = map.latLngToLayerPoint(positions[positions.length - 1])
  const length = Math.hypot(end.x - start.x, end.y - start.y)
  if (length < 1) return positions
  const offsetX = (-(end.y - start.y) / length) * offset
  const offsetY = ((end.x - start.x) / length) * offset
  return positions.map((position) => {
    const point = map.latLngToLayerPoint(position)
    return map.layerPointToLatLng(L.point(point.x + offsetX, point.y + offsetY))
  })
}

function markerDescription(mark: CourseMark, finishLineMode: CoursePreviewMapProps['finishLineMode']): string {
  if (mark.shortLabel === 'RC') return finishLineMode === 'shared-rc' ? '本部船・スタート／フィニッシュ兼用' : '本部船・スタート右端'
  if (mark.shortLabel === 'FIN') return 'フィニッシュ艇'
  if (mark.shortLabel === 'F') return 'フィニッシュマーク'
  if (mark.shortLabel === 'PIN') return 'ピン・左端'
  return mark.label
}

export function CoursePreviewMap({
  marks,
  route,
  comparison,
  planPending,
  locating,
  signalBoatPosition,
  windDirection,
  windSpeed,
  finishLineMode,
  coastClearance,
  currentPosition,
  selectedMarkId,
  navigationMarkId,
  onMarkSelect,
  onSignalBoatPositionChange,
}: CoursePreviewMapProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<LeafletMap | null>(null)
  const courseLayerRef = useRef<LayerGroup | null>(null)
  const markerLayerRef = useRef<LayerGroup | null>(null)
  const navigationLayerRef = useRef<LayerGroup | null>(null)
  const currentPositionMarkerRef = useRef<Marker | null>(null)
  const hasFittedCurrentPositionRef = useRef(false)
  const fittedMarkPositionsRef = useRef('')
  const initialCenterRef = useRef(signalBoatPosition)
  const onPositionChangeRef = useRef(onSignalBoatPositionChange)
  const onMarkSelectRef = useRef(onMarkSelect)
  const [mapReady, setMapReady] = useState(false)
  const [canvasSize, setCanvasSize] = useState('')
  const [showMap, setShowMap] = useState(false)
  const [tileError, setTileError] = useState(false)
  const [mapError, setMapError] = useState(false)
  const [editingSignalBoat, setEditingSignalBoat] = useState(false)
  const features = useMemo(() => buildCourseFeatures(marks, route), [marks, route])
  const selectedMark = marks.find((mark) => mark.id === selectedMarkId)
  const navigationActive = Boolean(selectedMark && navigationMarkId === selectedMark.id)
  const geographic = Boolean(showMap || locating || navigationActive || editingSignalBoat)
  const previousTrack = useMemo(() => comparison && !navigationActive
    ? buildCourseFeatures(comparison.marks, route).course.features[0]?.geometry.coordinates.map(toLatLng)
    : undefined, [comparison, navigationActive, route])

  useEffect(() => {
    onPositionChangeRef.current = onSignalBoatPositionChange
  }, [onSignalBoatPositionChange])

  useEffect(() => {
    onMarkSelectRef.current = onMarkSelect
  }, [onMarkSelect])

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    let active = true
    let frame = 0
    try {
      const center = toLatLng(initialCenterRef.current)
      const map = L.map(containerRef.current, {
        attributionControl: false,
        center,
        doubleClickZoom: true,
        minZoom: 6,
        maxZoom: 18,
        preferCanvas: false,
        scrollWheelZoom: true,
        touchZoom: true,
        zoom: 13.25,
        // A link switch can remove the map while Leaflet's delayed CSS
        // zoom completion is still trying to position its old map pane.
        zoomAnimation: false,
        zoomControl: false,
        zoomSnap: 0.25,
      })
      mapRef.current = map
      const zoomControl = L.control.zoom({ position: window.innerWidth <= 520 ? 'topright' : 'bottomright' }).addTo(map)
      map.on('resize', () => {
        const position = window.innerWidth <= 520 ? 'topright' : 'bottomright'
        if (zoomControl.getPosition() !== position) zoomControl.setPosition(position)
        setCanvasSize(map.getSize().x + ':' + map.getSize().y)
      })
      L.control.scale({ imperial: false, maxWidth: 84 }).addTo(map)
      L.control.attribution({ position: 'bottomright', prefix: false }).addTo(map)
      courseLayerRef.current = L.layerGroup().addTo(map)
      markerLayerRef.current = L.layerGroup().addTo(map)
      navigationLayerRef.current = L.layerGroup().addTo(map)
      frame = window.requestAnimationFrame(() => {
        if (!active) return
        map.invalidateSize(false)
        setCanvasSize(map.getSize().x + ':' + map.getSize().y)
        setMapReady(true)
      })
    } catch {
      window.queueMicrotask(() => {
        if (active) setMapError(true)
      })
    }
    return () => {
      active = false
      window.cancelAnimationFrame(frame)
      currentPositionMarkerRef.current?.remove()
      currentPositionMarkerRef.current = null
      mapRef.current?.remove()
      mapRef.current = null
      courseLayerRef.current = null
      markerLayerRef.current = null
      navigationLayerRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!mapReady || !map || !geographic) return
    const tiles = L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png', {
      attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noreferrer">国土地理院</a>',
      maxZoom: 18,
      minZoom: 6,
      opacity: 0.82,
    }).on('loading', () => setTileError(false))
      .on('tileerror', () => setTileError(true))
      .addTo(map)
    return () => { tiles.remove() }
  }, [geographic, mapReady])

  useEffect(() => {
    const map = mapRef.current
    const layer = courseLayerRef.current
    if (!map || !layer || !mapReady) return

    const drawCourse = () => {
      layer.clearLayers()
      const compactMap = map.getContainer().clientWidth <= 520
      const simplifiedMap = compactMap && (Boolean(navigationMarkId) || map.getZoom() < 14.25)
      const compactLabels = compactMap && map.getZoom() < 14.5
      const occupiedLabels = markLayout(map, marks, editingSignalBoat).occupied
      if (previousTrack) {
        L.polyline(previousTrack, { className: 'previous-track', color: '#637e92', dashArray: '4 6', weight: 2.5, interactive: false }).addTo(layer)
        previousTrack.forEach(point => L.circleMarker(point, {
          color: '#637e92', radius: 4, weight: 2, fillColor: 'white', fillOpacity: 1, interactive: false,
        }).addTo(layer))
      }
      features.startLine.features.forEach((feature) => {
        const positions = feature.geometry.coordinates.map(toLatLng)
        L.polyline(positions, { color: '#ffffff', weight: 9, opacity: 0.96, interactive: false }).addTo(layer)
        L.polyline(positions, { color: '#ff6b00', weight: 5, opacity: 1, interactive: false }).addTo(layer)
      })
      features.finishLine.features.forEach((feature) => {
        const positions = feature.geometry.coordinates.map(toLatLng)
        L.polyline(positions, { color: '#ffffff', weight: 9, opacity: 0.96, interactive: false }).addTo(layer)
        L.polyline(positions, { color: '#13a66b', weight: 5, opacity: 1, interactive: false }).addTo(layer)
      })
      features.courseSegments.features.forEach((feature) => {
        const offset = Number(feature.properties?.offset ?? 0)
        const positions = offsetLine(map, feature.geometry.coordinates, offset)
        L.polyline(positions, {
          className: 'course-track', color: '#0967bd',
          dashArray: geographic ? '10 6' : undefined,
          weight: navigationMarkId ? 2 : 4,
          opacity: navigationMarkId ? 0.28 : 0.82,
          interactive: false,
        }).addTo(layer)
        if (positions.length < 2 || (simplifiedMap && navigationMarkId)) return
        const from = positions[0]
        const to = positions[positions.length - 1]
        const a = map.latLngToContainerPoint(from)
        const b = map.latLngToContainerPoint(to)
        if (a.distanceTo(b) < 56) return
        const arrowPoint = a.add(b.subtract(a).multiplyBy(0.62))
        const box = { left: arrowPoint.x - 8, top: arrowPoint.y - 8, right: arrowPoint.x + 8, bottom: arrowPoint.y + 8 }
        if (occupiedLabels.some(other => boxesOverlap(other, box))) return
        occupiedLabels.push(box)
        const heading = bearingDegrees([from.lng, from.lat], [to.lng, to.lat])
        const arrow = document.createElement('span')
        arrow.textContent = '▲'
        arrow.style.transform = `rotate(${heading}deg)`
        L.marker(map.containerPointToLatLng(arrowPoint), {
          icon: L.divIcon({ className: 'pre-event-course-arrow', html: arrow, iconSize: [20, 20], iconAnchor: [10, 10] }),
          interactive: false,
          keyboard: false,
        }).addTo(layer)
      })
      features.gates.features.forEach((feature) => {
        L.polyline(feature.geometry.coordinates.map(toLatLng), { className: 'gate-line', color: '#7b4bb7', dashArray: '6 5', weight: 4, interactive: false }).addTo(layer)
      })
      if (simplifiedMap || planPending) return
      // Each distance belongs to the first traversal of a segment. Keep
      // its label on that leg, especially beside the older dashed course.
      const legs = features.courseSegments.features.filter(item => item.properties?.repeatIndex === 1)
      features.legLabels.features.forEach((feature, index) => {
        const position = toLatLng(feature.geometry.coordinates)
        const size: L.PointTuple = compactLabels ? [78, 24] : [84, 32]
        const label = compactLabels ? feature.properties?.compactLabel : feature.properties?.label
        const [start, end] = legs[index].geometry.coordinates.map(point => map.latLngToContainerPoint(toLatLng(point)))
        const mid = map.latLngToContainerPoint(position)
        const along = [0.43, 0.35, 0.51, 0.76, 0.25, 0.83].map((fraction): L.PointTuple => {
          const delta = start.add(end.subtract(start).multiplyBy(fraction)).subtract(mid)
          return [delta.x, delta.y]
        })
        const offset = chooseLabelOffset(map, position, size, occupiedLabels, along)
        if (!offset) return
        L.marker(position, {
          icon: textIcon(`pre-event-course-label is-distance${compactLabels ? ' is-compact' : ''}`, String(label ?? ''), size, offset),
          interactive: false,
          keyboard: false,
        }).addTo(layer)
      })
      if (compactMap && map.getZoom() < 13.75) return
      features.turnLabels.features.forEach((feature) => {
        const position = toLatLng(feature.geometry.coordinates)
        const size: L.PointTuple = [64, 32]
        const offset = chooseLabelOffset(map, position, size, occupiedLabels)
        if (!offset) return
        L.marker(position, {
          icon: textIcon('pre-event-course-label is-angle', String(feature.properties?.label ?? ''), size, offset),
          interactive: false,
          keyboard: false,
        }).addTo(layer)
      })
    }

    drawCourse()
    map.on('moveend resize', drawCourse)
    return () => {
      map.off('moveend resize', drawCourse)
      layer.clearLayers()
    }
  }, [features, geographic, previousTrack, planPending, mapReady, marks, navigationMarkId, editingSignalBoat, tileError, coastClearance.label])

  useEffect(() => {
    const map = mapRef.current
    const layer = markerLayerRef.current
    if (!map || !layer || !mapReady) return
    const drawMarkers = () => {
      layer.clearLayers()
      const { anchors, offsets } = markLayout(map, marks, editingSignalBoat)
      marks.forEach((mark, index) => {
        const element = document.createElement('div')
        element.className = `pre-event-map-mark ${mark.shortLabel === 'RC' ? 'is-signal-boat' : ''} ${mark.shortLabel === 'PIN' ? 'is-start-pin' : ''} ${mark.shortLabel === 'FIN' ? 'is-finish-boat' : ''} ${mark.shortLabel === 'F' ? 'is-finish-mark' : ''} ${mark.isGate ? 'is-gate' : ''} ${mark.shortLabel === 'RC' && editingSignalBoat ? 'is-editable' : ''} ${mark.actual ? 'is-recorded' : ''} ${mark.id === selectedMarkId ? 'is-selected' : ''} ${mark.id === navigationMarkId ? 'is-navigation-target' : ''} ${navigationMarkId && mark.id !== navigationMarkId ? 'is-navigation-muted' : ''}`
        element.setAttribute('aria-label', mark.shortLabel === 'RC'
          ? editingSignalBoat ? '本部船・押したままドラッグして移動' : '本部船・右端（移動ロック中）'
          : mark.label)
        const strong = document.createElement('strong')
        strong.textContent = mark.shortLabel
        const detail = document.createElement('span')
        detail.textContent = markerDescription(mark, finishLineMode)
        element.appendChild(strong)
        element.appendChild(detail)
        const signalBoat = mark.shortLabel === 'RC'
        const { width, height, x, y } = anchors[index]
        const [dx, dy] = offsets[index]
        const position = toLatLng(mark.actual ?? mark.target)
        if (dx || dy) {
          const end = map.containerPointToLatLng([x + dx, y + dy])
          L.polyline([position, end], { className: 'label-leader', color: '#173e59', weight: 1.5, interactive: false }).addTo(layer)
          L.circleMarker(position, {
            radius: 3.5, color: '#fff', weight: 1.5, fillColor: '#173e59', fillOpacity: 1, interactive: false,
          }).addTo(layer)
        }
        const marker = L.marker(position, {
          autoPan: true,
          draggable: signalBoat && editingSignalBoat,
          // Keep RC reachable even if PIN overlaps its touch target at low zoom.
          zIndexOffset: signalBoat && editingSignalBoat ? 2000 : 1000,
          icon: L.divIcon({
            className: 'pre-event-leaflet-marker',
            html: element.outerHTML,
            iconAnchor: [width / 2 - dx, height / 2 - dy],
            iconSize: [width, height],
          }),
          keyboard: true,
          alt: mark.label,
          title: markerDescription(mark, finishLineMode),
        }).addTo(layer)
        const button = marker.getElement()
        button?.setAttribute('aria-label', markerDescription(mark, finishLineMode))
        button?.setAttribute('aria-pressed', String(mark.id === selectedMarkId))
        marker.on('click', (event) => {
          L.DomEvent.stopPropagation(event.originalEvent)
          onMarkSelectRef.current(mark)
        })
        if (signalBoat) marker.on('dragend', () => {
          const next = marker.getLatLng()
          marker.setLatLng(toLatLng(mark.actual ?? mark.target))
          onPositionChangeRef.current?.([next.lng, next.lat])
        })
      })
    }

    const positionKey = JSON.stringify([canvasSize, previousTrack, marks.map(mark => mark.actual ?? mark.target)])
    if (navigationMarkId && marks.some((mark) => mark.id === navigationMarkId)) {
      // Navigation zooms to a single mark. Refit the course once it ends.
      fittedMarkPositionsRef.current = ''
    } else if (fittedMarkPositionsRef.current !== positionKey) {
      map.stop()
      map.invalidateSize({ pan: false })
      fittedMarkPositionsRef.current = positionKey
      const bounds = L.latLngBounds(marks.map((mark) => toLatLng(mark.actual ?? mark.target)))
      if (previousTrack) previousTrack.forEach(point => bounds.extend(point))
      if (bounds.isValid()) map.fitBounds(bounds, {
        animate: false,
        maxZoom: 15,
        paddingBottomRight: map.getContainer().clientWidth <= 520 ? [46, 62] : [86, 90],
        paddingTopLeft: map.getContainer().clientWidth <= 520 ? [46, 44] : [86, 68],
      })
    }
    drawMarkers()
    map.on('moveend resize', drawMarkers)
    return () => {
      map.off('moveend resize', drawMarkers)
      layer.clearLayers()
    }
  }, [canvasSize, geographic, previousTrack, editingSignalBoat, finishLineMode, mapReady, marks, navigationMarkId, selectedMarkId, tileError, coastClearance.label])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    if (!currentPosition) {
      currentPositionMarkerRef.current?.remove()
      currentPositionMarkerRef.current = null
      hasFittedCurrentPositionRef.current = false
      return
    }
    if (!currentPositionMarkerRef.current) {
      const element = document.createElement('div')
      element.className = 'pre-event-current-position'
      element.setAttribute('aria-label', '自分の現在地')
      element.innerHTML = '<span></span><strong>自分</strong>'
      currentPositionMarkerRef.current = L.marker(toLatLng(currentPosition), {
        icon: L.divIcon({ className: 'pre-event-leaflet-current', html: element, iconSize: [28, 28], iconAnchor: [14, 14] }),
        interactive: false,
        keyboard: false,
      }).addTo(map)
    }
    currentPositionMarkerRef.current.setLatLng(toLatLng(currentPosition))
    if (hasFittedCurrentPositionRef.current) return
    hasFittedCurrentPositionRef.current = true
    const bounds = L.latLngBounds(marks.map((mark) => toLatLng(mark.actual ?? mark.target)))
    // A distant device (e.g. planning from school) would collapse all marks
    // into one target. Navigation fits the device and destination separately.
    if (!bounds.isValid() || !bounds.pad(0.5).contains(toLatLng(currentPosition))) return
    bounds.extend(toLatLng(currentPosition))
    map.fitBounds(bounds, { animate: false, maxZoom: 15, padding: [56, 64] })
  }, [currentPosition, mapReady, marks])

  useEffect(() => {
    const map = mapRef.current
    const layer = navigationLayerRef.current
    if (!map || !layer || !mapReady) return
    layer.clearLayers()
    const targetMark = marks.find((mark) => mark.id === navigationMarkId)
    if (!targetMark) return
    const target = toLatLng(targetMark.actual ?? targetMark.target)
    L.circleMarker(target, {
      radius: 14,
      color: '#ffffff',
      weight: 3,
      fillColor: '#087ee8',
      fillOpacity: 0.08,
      interactive: false,
    }).addTo(layer)
    if (!currentPosition) {
      map.setView(target, Math.max(map.getZoom(), 15), { animate: false })
      return
    }
    const current = toLatLng(currentPosition)
    L.polyline([current, target], { color: '#ffffff', weight: 7, opacity: 0.92, interactive: false }).addTo(layer)
    L.polyline([current, target], { color: '#087ee8', weight: 3, dashArray: '9 6', opacity: 0.95, interactive: false }).addTo(layer)
    map.fitBounds(L.latLngBounds([current, target]), {
      animate: false,
      maxZoom: 15.5,
      paddingTopLeft: [52, 52],
      paddingBottomRight: [52, 52],
    })
    return () => {
      layer.clearLayers()
    }
  }, [canvasSize, currentPosition, mapReady, marks, navigationMarkId])

  useEffect(() => {
    const map = mapRef.current
    const container = containerRef.current
    if (!map || !container || !mapReady || typeof ResizeObserver === 'undefined') return
    let frame = 0
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => map.invalidateSize(false))
    })
    observer.observe(container)
    return () => {
      observer.disconnect()
      window.cancelAnimationFrame(frame)
    }
  }, [mapReady])

  return (
    <section className={`pre-event-map ${geographic ? 'is-geographic' : 'is-diagram'} ${navigationActive ? 'is-navigating' : ''}`} aria-label="入力条件から作成した推奨マーク配置">
      <div ref={containerRef} className="pre-event-map__canvas" aria-label="推奨マーク配置の地図" />
      {mapError && (
        <div className="pre-event-map__compat-error" role="alert">
          <AlertTriangle size={20} />
          <span><strong>地図の初期化に失敗しました</strong><small>通常のSafariまたはChromeで開き直してください。</small></span>
          <button type="button" onClick={() => window.location.reload()}>再試行</button>
        </div>
      )}
      {!geographic && (
        <svg className="chart-grid" aria-hidden="true" width="100%" height="100%">
          <defs>
            <pattern id="chart-mesh" width="32" height="32" patternUnits="userSpaceOnUse">
              <path d="M0 32V0H32" stroke="#b6d4e4" strokeWidth="1" fill="none" />
              <path d="M0 4V0H4" stroke="#96bed4" strokeWidth="2" fill="none" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#chart-mesh)" />
        </svg>
      )}
      {!navigationActive && <WindCompass degrees={windDirection} knots={windSpeed} />}
      {!locating && !navigationActive && !editingSignalBoat && (
        <button type="button" className="chart-mode" aria-pressed={showMap} onClick={() => setShowMap(value => !value)}>
          {showMap ? <Grid2X2 size={18} /> : <MapIcon size={18} />}
          {showMap ? '配置図へ' : '地図へ'}
        </button>
      )}
      {previousTrack && comparison && <div className="chart-key">旧配置 {formatTrueBearing(comparison.wind, { padInteger: 3 })}</div>}
      <div className={`pre-event-map__clearance is-${coastClearance.status}`}>
        {coastClearance.status === 'safe' ? <ShieldCheck size={15} /> : <AlertTriangle size={15} />}
        <strong>{geographic && tileError && <span className="map-tile-warning">背景地図を取得できません<br /></span>}{coastClearance.label}</strong>
      </div>
      {!navigationActive && (
        <>
          {onSignalBoatPositionChange && <button
            type="button"
            className={`pre-event-map__edit-toggle ${editingSignalBoat ? 'is-active' : ''}`}
            aria-pressed={editingSignalBoat}
            onClick={() => setEditingSignalBoat((current) => !current)}
          >
            {editingSignalBoat ? <Check size={15} /> : <Move size={15} />}
            {editingSignalBoat ? '移動を完了' : '本部船の位置を変える'}
          </button>}
          {editingSignalBoat && <p className="pre-event-map__hint">RCをドラッグして移動</p>}
          <select
            hidden={editingSignalBoat}
            className="pre-event-map__mark-picker"
            aria-label="地図のマークを選ぶ"
            value={selectedMark?.id ?? ''}
            onChange={(event) => {
              const next = marks.find((mark) => mark.id === event.target.value)
              if (next) onMarkSelect(next)
            }}
          >
            <option value="" disabled>マーク一覧</option>
            {marks.map((mark) => <option key={mark.id} value={mark.id}>{mark.shortLabel} {mark.label}</option>)}
          </select>
        </>
      )}
    </section>
  )
}
