import { normalizeCoursePresetCode, type CoursePresetCode } from '../shared/coursePresets'
import type { LngLat, SailingClass } from './domain'
import { isValidCustomFinishDistanceMetres } from '../shared/finishDistance'

export interface SharedCoursePayload {
  version: 1
  revision?: { series: string; number: number; createdAt?: number }
  className: SailingClass
  courseCode: CoursePresetCode
  signalBoatPosition: LngLat
  windDirection: number
  referenceWindDirection?: number
  windSpeed: number
  lowerGate: boolean
  finishLineMode: 'separate' | 'shared-rc'
  finishDistanceMetres?: number
  targetLengthMetres: number
  targetMinutes: number
  participantCount?: number
  distanceBasis: 'target-time' | 'wind-standard' | 'first-mark-distance'
  marks: Record<string, LngLat>
}

const SAILING_CLASSES = new Set<SailingClass>(['OP', 'ILCA 4', 'ILCA 6', 'ILCA 7', '420', '470', 'スナイプ'])
const COURSE_CODES = new Set<CoursePresetCode>(['O2', 'I2', 'L2', 'L3', 'W2', 'T2', 'トライアングル'])

export function validPosition(value: unknown): value is LngLat {
  return Array.isArray(value)
    && value.length === 2
    && value.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))
    && value[0] >= -180
    && value[0] <= 180
    && value[1] >= -85
    && value[1] <= 85
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  bytes.forEach((byte) => { binary += String.fromCharCode(byte) })
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '')
}

function decodeBase64Url(value: string): string {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/')
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')
  const binary = atob(padded)
  return new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)))
}

export function encodeSharedCourse(payload: SharedCoursePayload): string {
  return encodeBase64Url(JSON.stringify(payload))
}

export function decodeSharedCourse(encoded: string): SharedCoursePayload | undefined {
  try {
    const value = JSON.parse(decodeBase64Url(encoded)) as Partial<SharedCoursePayload>
    if (
      value.version !== 1
      || !value.className || !SAILING_CLASSES.has(value.className)
      || !value.courseCode || !COURSE_CODES.has(value.courseCode)
      || (value.revision !== undefined && (
        !value.revision || typeof value.revision.series !== 'string'
        || !/^[A-F0-9]{8}$/u.test(value.revision.series)
        || !Number.isSafeInteger(value.revision.number) || value.revision.number < 1
        || (value.revision.createdAt !== undefined && (
          !Number.isSafeInteger(value.revision.createdAt) || value.revision.createdAt <= 0
          || value.revision.createdAt >= Date.UTC(10000, 0, 1, -9)
        ))
        || normalizeCoursePresetCode(value.className, value.courseCode) !== value.courseCode
      ))
      || !validPosition(value.signalBoatPosition)
      || typeof value.windDirection !== 'number' || !Number.isInteger(value.windDirection) || value.windDirection < 0 || value.windDirection >= 360
      || (value.referenceWindDirection !== undefined && (!Number.isInteger(value.referenceWindDirection) || value.referenceWindDirection < 0 || value.referenceWindDirection >= 360))
      || typeof value.windSpeed !== 'number' || value.windSpeed < 1 || value.windSpeed > 40 || !Number.isInteger(value.windSpeed * 10)
      || typeof value.lowerGate !== 'boolean'
      || (value.finishLineMode !== 'separate' && value.finishLineMode !== 'shared-rc')
      || (value.finishDistanceMetres !== undefined && !isValidCustomFinishDistanceMetres(value.finishDistanceMetres))
      || typeof value.targetLengthMetres !== 'number' || value.targetLengthMetres < 500 || value.targetLengthMetres > 100_000
      || typeof value.targetMinutes !== 'number' || !Number.isInteger(value.targetMinutes) || value.targetMinutes < 15 || value.targetMinutes > 180
      || (value.participantCount !== undefined && (
        typeof value.participantCount !== 'number'
        || !Number.isInteger(value.participantCount)
        || value.participantCount < 1
        || value.participantCount > 300
      ))
      || (
        value.distanceBasis !== 'target-time'
        && value.distanceBasis !== 'wind-standard'
        && value.distanceBasis !== 'first-mark-distance'
      )
      || !value.marks || typeof value.marks !== 'object' || Array.isArray(value.marks)
      || !Object.values(value.marks).every(validPosition)
    ) return undefined
    return value as SharedCoursePayload
  } catch {
    return undefined
  }
}

export function sharedCourseFromHash(hash: string): SharedCoursePayload | undefined {
  const values = new URLSearchParams(hash.replace(/^#/u, '')).getAll('course')
  return values.length === 1 ? decodeSharedCourse(values[0]) : undefined
}

export function buildSharedCourseUrl(baseUrl: string, payload: SharedCoursePayload): string {
  const url = new URL(baseUrl)
  url.hash = new URLSearchParams({ course: encodeSharedCourse(payload) }).toString()
  return url.toString()
}
