import { describe, expect, it } from 'vitest'
import { buildSharedCourseUrl, decodeSharedCourse, encodeSharedCourse, sharedCourseFromHash, type SharedCoursePayload } from '../src/courseShare'

const payload: SharedCoursePayload = {
  version: 1,
  className: '470',
  courseCode: 'O2',
  signalBoatPosition: [131.5221959, 33.2786648],
  windDirection: 350,
  windSpeed: 8.5,
  lowerGate: true,
  finishLineMode: 'shared-rc',
  targetLengthMetres: 5_400,
  targetMinutes: 50,
  participantCount: 24,
  distanceBasis: 'target-time',
  marks: {
    RC: [131.5221959, 33.2786648],
    '3P': [131.516, 33.275],
    F: [131.5221, 33.2782],
  },
}

describe('course-only sharing', () => {
  it('round-trips an optional creation instant and rejects invalid timestamps', () => {
    const timed = (createdAt: number) => ({ ...payload, revision: { series: 'BCAA2581', number: 1, createdAt } })
    for (const instant of [1, 1_800_000_000_000, 253402268399999]) {
      expect(decodeSharedCourse(encodeSharedCourse(timed(instant)))).toEqual(timed(instant))
    }
    for (const instant of [-1, 0, 1.1, NaN, Number.MAX_SAFE_INTEGER]) {
      expect(decodeSharedCourse(encodeSharedCourse(timed(instant)))).toBeUndefined()
    }
  })

  it('retains the comparison wind and revision across all true bearings and rejects invalid metadata', () => {
    const revision = { series: 'DB5632C1', number: 2 }
    for (let windDirection = 0; windDirection < 360; windDirection++) {
      const value = { ...payload, revision, windDirection, referenceWindDirection: 359 - windDirection }
      expect(decodeSharedCourse(encodeSharedCourse(value))).toEqual(value)
    }
    for (const bad of [{ number: 0 }, { number: 2.5 }, { series: 'invalid' }]) {
      expect(decodeSharedCourse(encodeSharedCourse({ ...payload, revision: { ...revision, ...bad } }))).toBeUndefined()
    }
    expect(decodeSharedCourse(encodeSharedCourse({ ...payload, referenceWindDirection: 360 }))).toBeUndefined()
  })
  it('round-trips all configured mark coordinates without an event record', () => {
    expect(decodeSharedCourse(encodeSharedCourse(payload))).toEqual(payload)
  })

  it('loads the course from a share URL fragment', () => {
    const url = buildSharedCourseUrl('https://sailing-race-supporter.dit-lab.workers.dev/', payload)
    expect(sharedCourseFromHash(new URL(url).hash)).toEqual(payload)
  })

  it('preserves an RO-entered 1-mark distance workflow', () => {
    const manualDistance = { ...payload, targetLengthMetres: 4_237.8, distanceBasis: 'first-mark-distance' as const }
    expect(decodeSharedCourse(encodeSharedCourse(manualDistance))).toEqual(manualDistance)
  })

  it('round-trips an optional custom finish distance while accepting old links without it', () => {
    const custom = { ...payload, finishLineMode: 'separate' as const, finishDistanceMetres: 0.25 * 1_852 }
    expect(decodeSharedCourse(encodeSharedCourse(custom))).toEqual(custom)
    expect(decodeSharedCourse(encodeSharedCourse(payload))).toEqual(payload)
  })

  it('accepts old shared links without participant count and validates a supplied count', () => {
    const oldPayload: SharedCoursePayload = { ...payload }
    delete oldPayload.participantCount
    expect(decodeSharedCourse(encodeSharedCourse(oldPayload))).toEqual(oldPayload)
    expect(decodeSharedCourse(encodeSharedCourse({ ...payload, participantCount: 0 }))).toBeUndefined()
  })

  it('rejects malformed or out-of-range shared data', () => {
    for (const windSpeed of [0.9, 8.25, 41]) {
      expect(decodeSharedCourse(encodeSharedCourse({ ...payload, windSpeed }))).toBeUndefined()
    }
    expect(decodeSharedCourse(encodeSharedCourse({ ...payload, windDirection: 10.5 }))).toBeUndefined()
    expect(decodeSharedCourse(encodeSharedCourse({ ...payload, targetMinutes: 20.2 }))).toBeUndefined()
    expect(decodeSharedCourse('not-base64')).toBeUndefined()
    expect(decodeSharedCourse(encodeSharedCourse({ ...payload, windDirection: 400 }))).toBeUndefined()
    expect(decodeSharedCourse(encodeSharedCourse({ ...payload, finishDistanceMetres: 20 }))).toBeUndefined()
  })
})
