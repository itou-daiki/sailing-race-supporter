import type { LngLat } from './domain'

export type CoordinateEntryMode = 'dmm-tail-4' | 'decimal-tail-4' | 'decimal-full'

export interface DecimalTailParts {
  prefix: string
  tail: string
}

export interface DecimalMinuteTailParts extends DecimalTailParts {
  hemisphere: 'N' | 'S' | 'E' | 'W'
}

function coordinateHemisphere(value: number, axis: 'latitude' | 'longitude'): 'N' | 'S' | 'E' | 'W' {
  return axis === 'latitude'
    ? (value < 0 ? 'S' : 'N')
    : (value < 0 ? 'W' : 'E')
}

export function decimalTailParts(value: number): DecimalTailParts {
  if (!Number.isFinite(value)) throw new Error('基準座標が不正です')
  const sign = value < 0 ? '-' : ''
  const [degrees, decimals] = Math.abs(value).toFixed(6).split('.')
  return {
    prefix: `${sign}${degrees}.${decimals.slice(0, 2)}`,
    tail: decimals.slice(2),
  }
}

function decimalMinuteParts(value: number): { degrees: number; wholeMinutes: number; tail: string } {
  if (!Number.isFinite(value)) throw new Error('基準座標が不正です')
  let degrees = Math.floor(Math.abs(value))
  let minuteTenThousandths = Math.round((Math.abs(value) - degrees) * 60 * 10_000)
  if (minuteTenThousandths >= 60 * 10_000) {
    degrees += 1
    minuteTenThousandths = 0
  }
  return {
    degrees,
    wholeMinutes: Math.floor(minuteTenThousandths / 10_000),
    tail: String(minuteTenThousandths % 10_000).padStart(4, '0'),
  }
}

export function decimalMinuteTailParts(
  value: number,
  axis: 'latitude' | 'longitude',
): DecimalMinuteTailParts {
  const parts = decimalMinuteParts(value)
  const hemisphere = coordinateHemisphere(value, axis)
  return {
    hemisphere,
    prefix: `${hemisphere} ${parts.degrees}°${String(parts.wholeMinutes).padStart(2, '0')}.`,
    tail: parts.tail,
  }
}

export function formatCoordinateDecimalMinutes(
  value: number,
  axis: 'latitude' | 'longitude',
): string {
  const parts = decimalMinuteParts(value)
  const hemisphere = coordinateHemisphere(value, axis)
  return `${hemisphere}${parts.degrees}°${String(parts.wholeMinutes).padStart(2, '0')}.${parts.tail}′`
}

export function formatCoordinateDegreesMinutesSeconds(
  value: number,
  axis: 'latitude' | 'longitude',
): string {
  if (!Number.isFinite(value)) throw new Error('基準座標が不正です')
  const hemisphere = coordinateHemisphere(value, axis)
  let degrees = Math.floor(Math.abs(value))
  const rawMinutes = (Math.abs(value) - degrees) * 60
  let minutes = Math.floor(rawMinutes)
  let secondsHundredths = Math.round((rawMinutes - minutes) * 60 * 100)
  if (secondsHundredths >= 6_000) {
    secondsHundredths = 0
    minutes += 1
  }
  if (minutes >= 60) {
    minutes = 0
    degrees += 1
  }
  return `${hemisphere}${degrees}°${String(minutes).padStart(2, '0')}′${(secondsHundredths / 100).toFixed(2).padStart(5, '0')}″`
}

export function formatPositionDecimalMinutes(position: LngLat): string {
  return `${formatCoordinateDecimalMinutes(position[1], 'latitude')} ${formatCoordinateDecimalMinutes(position[0], 'longitude')}`
}

export function formatPositionDegreesMinutesSeconds(position: LngLat): string {
  return `${formatCoordinateDegreesMinutesSeconds(position[1], 'latitude')} ${formatCoordinateDegreesMinutesSeconds(position[0], 'longitude')}`
}

function coordinateFromTail(reference: number, tail: string, label: string): number {
  if (!/^\d{4}$/u.test(tail)) throw new Error(`${label}の末尾4桁を半角数字で入力してください`)
  const parts = decimalTailParts(reference)
  return Number(`${parts.prefix}${tail}`)
}

export function positionFromDecimalTails(
  reference: LngLat,
  latitudeTail: string,
  longitudeTail: string,
): LngLat {
  const latitude = coordinateFromTail(reference[1], latitudeTail, '緯度')
  const longitude = coordinateFromTail(reference[0], longitudeTail, '経度')
  if (latitude < -85 || latitude > 85 || longitude < -180 || longitude > 180) {
    throw new Error('入力座標が利用可能な範囲外です')
  }
  return [longitude, latitude]
}

function coordinateFromDecimalMinuteTail(
  reference: number,
  tail: string,
  label: string,
): number {
  if (!/^\d{4}$/u.test(tail)) throw new Error(`${label}の分の末尾4桁を半角数字で入力してください`)
  const parts = decimalMinuteParts(reference)
  const minutes = parts.wholeMinutes + Number(tail) / 10_000
  return (reference < 0 ? -1 : 1) * (parts.degrees + minutes / 60)
}

export function positionFromDecimalMinuteTails(
  reference: LngLat,
  latitudeTail: string,
  longitudeTail: string,
): LngLat {
  const latitude = coordinateFromDecimalMinuteTail(reference[1], latitudeTail, '緯度')
  const longitude = coordinateFromDecimalMinuteTail(reference[0], longitudeTail, '経度')
  if (latitude < -85 || latitude > 85 || longitude < -180 || longitude > 180) {
    throw new Error('入力座標が利用可能な範囲外です')
  }
  return [longitude, latitude]
}

export function positionFromFullDecimal(latitudeText: string, longitudeText: string): LngLat {
  const latitudeValue = latitudeText.trim()
  const longitudeValue = longitudeText.trim()
  if (!latitudeValue || !longitudeValue) throw new Error('緯度・経度を10進度で入力してください')
  const latitude = Number(latitudeValue)
  const longitude = Number(longitudeValue)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error('緯度・経度を10進度で入力してください')
  }
  if (latitude < -85 || latitude > 85 || longitude < -180 || longitude > 180) {
    throw new Error('入力座標が利用可能な範囲外です')
  }
  return [longitude, latitude]
}
