import { useEffect, useState } from 'react'
import { validPosition } from './courseShare'
import type { LngLat } from './domain'

export interface PlanningFix {
  position: LngLat
  accuracy: number
  timestamp: number
}

export function planningFix({ coords, timestamp }: GeolocationPosition): PlanningFix | undefined {
  const position: LngLat = [coords.longitude, coords.latitude]
  if (!validPosition(position) || !Number.isFinite(coords.accuracy) || coords.accuracy < 0
    || !Number.isFinite(timestamp) || timestamp > Date.now() + 1000) return
  return { position, accuracy: coords.accuracy, timestamp }
}

export function fixError(fix: PlanningFix, now = Date.now()) {
  if (now - fix.timestamp > 30_000) return `古い位置（${Math.floor((now - fix.timestamp) / 1000)}秒前）。再測位してください。`
  if (fix.accuracy > 15) return `GPS精度不良（±${Math.ceil(fix.accuracy)} m）。精度が15 m以内になるまでお待ちください。`
}

export function useNavigationFix(markId?: string) {
  const [reading, setReading] = useState<{ markId: string; fix?: PlanningFix; error?: string }>()
  useEffect(() => {
    if (!markId) return
    let active = true
    let watchId: number | undefined
    let lastTimestamp = -Infinity
    const fail = (error?: GeolocationPositionError) => {
      if (!active) return
      setReading({ markId, error: error?.code === 1
        ? '位置情報が許可されていません。端末の設定を確認し、案内を開始し直してください。'
        : '現在地を取得できません。案内を開始し直してください。' })
    }
    try {
      watchId = navigator.geolocation.watchPosition(position => {
        if (!active || position.timestamp < lastTimestamp) return
        const fix = planningFix(position)
        if (!fix) return fail()
        lastTimestamp = fix.timestamp
        setReading({ markId, fix })
      }, fail, { enableHighAccuracy: true, maximumAge: 3_000, timeout: 15_000 })
    } catch {
      window.queueMicrotask(() => fail())
    }
    return () => {
      active = false
      if (watchId !== undefined) navigator.geolocation.clearWatch(watchId)
      setReading(undefined)
    }
  }, [markId])
  return markId && reading?.markId === markId ? reading : undefined
}

// Update even when the GPS stops delivering callbacks.
export function useFixClock(active: boolean) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    const update = () => setNow(Date.now())
    window.queueMicrotask(update)
    const interval = window.setInterval(update, 1000)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', update)
    }
  }, [active])
  return now
}
