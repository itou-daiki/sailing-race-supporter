import { courseSailingDistanceModel, type CourseTemplate, type FinishLineMode } from './courseGeometry.js'

export type SupportedSailingClass =
  | 'OP'
  | 'ILCA 4'
  | 'ILCA 6'
  | 'ILCA 7'
  | '420'
  | '470'
  | 'スナイプ'

export interface ClassPerformanceProfile {
  className: SupportedSailingClass
  targetMinutes: number
  upwindKnotsAt8: number
  downwindKnotsAt8: number
  reachKnotsAt8: number
}

export const CLASS_PERFORMANCE_PROFILES: readonly ClassPerformanceProfile[] = [
  { className: 'OP', targetMinutes: 50, upwindKnotsAt8: 3.1, downwindKnotsAt8: 3.5, reachKnotsAt8: 4.0 },
  { className: 'ILCA 4', targetMinutes: 50, upwindKnotsAt8: 3.8, downwindKnotsAt8: 4.2, reachKnotsAt8: 4.8 },
  { className: 'ILCA 6', targetMinutes: 50, upwindKnotsAt8: 4.1, downwindKnotsAt8: 4.6, reachKnotsAt8: 5.2 },
  { className: 'ILCA 7', targetMinutes: 50, upwindKnotsAt8: 4.3, downwindKnotsAt8: 4.8, reachKnotsAt8: 5.4 },
  { className: '420', targetMinutes: 45, upwindKnotsAt8: 4.6, downwindKnotsAt8: 5.8, reachKnotsAt8: 6.4 },
  { className: '470', targetMinutes: 50, upwindKnotsAt8: 5.1, downwindKnotsAt8: 6.6, reachKnotsAt8: 7.3 },
  { className: 'スナイプ', targetMinutes: 60, upwindKnotsAt8: 4.3, downwindKnotsAt8: 4.8, reachKnotsAt8: 5.1 },
] as const

export interface CourseLengthRecommendation {
  /** Estimated distance sailed from start to finish. */
  nauticalMiles: number
  /** Estimated distance sailed from start to finish. */
  kilometres: number
  /** Recommended length of the first windward leg. */
  firstLegNauticalMiles: number
  /** Recommended length of the first windward leg. */
  firstLegKilometres: number
  estimatedAverageSpeedKnots: number
  /** Speeds used after applying the selected wind-speed correction. */
  legSpeedsKnots: {
    closeHauledVmg: number
    reach: number
    downwindVmg: number
  }
  /** Share of the generated route assigned to each point of sail. */
  legDistanceShare: {
    closeHauled: number
    reach: number
    downwind: number
  }
  confidence: 'low'
}

function windSpeedFactor(windKnots: number): number {
  if (windKnots <= 3) return 0.58
  if (windKnots <= 6) return 0.58 + ((windKnots - 3) / 3) * 0.28
  if (windKnots <= 8) return 0.86 + ((windKnots - 6) / 2) * 0.14
  if (windKnots <= 10) return 1 + ((windKnots - 8) / 2) * 0.1
  if (windKnots <= 16) return 1.1 + ((windKnots - 10) / 6) * 0.12
  return 1.22
}

function adjustedLegSpeeds(className: SupportedSailingClass, windKnots: number) {
  const profile = CLASS_PERFORMANCE_PROFILES.find((item) => item.className === className)
  if (!profile) throw new Error(`Unsupported sailing class: ${className}`)
  const factor = windSpeedFactor(windKnots)
  return {
    profile,
    closeHauledVmg: profile.upwindKnotsAt8 * factor,
    reach: profile.reachKnotsAt8 * factor,
    downwindVmg: profile.downwindKnotsAt8 * factor,
  }
}

export function estimatedCourseDurationMinutes(
  className: SupportedSailingClass,
  windKnots: number,
  firstLegLengthMetres: number,
  courseCode: CourseTemplate = className === 'スナイプ' ? 'W2' : 'O2',
  finishLineMode: FinishLineMode = 'separate',
  finishDistanceMetres?: number,
): number {
  const speeds = adjustedLegSpeeds(className, windKnots)
  const distanceModel = courseSailingDistanceModel(courseCode, className, windKnots, finishLineMode, finishDistanceMetres)
  const firstLegNauticalMiles = Math.max(0, firstLegLengthMetres) / 1_852
  const fixedFinishNauticalMiles = distanceModel.fixedFinishDistanceMetres / 1_852
  const finishSpeed = distanceModel.finishPointOfSail === 'reach' ? speeds.reach : speeds.downwindVmg
  const durationHours =
    firstLegNauticalMiles * (
      distanceModel.closeHauledLegs / speeds.closeHauledVmg
      + distanceModel.downwindLegs / speeds.downwindVmg
      + distanceModel.reachLegs / speeds.reach
    )
    + fixedFinishNauticalMiles / finishSpeed
  return durationHours * 60
}

export function recommendedCourseLength(
  className: SupportedSailingClass,
  windKnots: number,
  targetMinutes?: number,
  courseCode: CourseTemplate = className === 'スナイプ' ? 'W2' : 'O2',
  finishLineMode: FinishLineMode = 'separate',
  finishDistanceMetres?: number,
): CourseLengthRecommendation {
  const speeds = adjustedLegSpeeds(className, windKnots)
  const { profile } = speeds
  const distanceModel = courseSailingDistanceModel(courseCode, className, windKnots, finishLineMode, finishDistanceMetres)
  const upwindSpeed = speeds.closeHauledVmg
  const downwindSpeed = speeds.downwindVmg
  const reachSpeed = speeds.reach
  const durationHours = (targetMinutes ?? profile.targetMinutes) / 60
  const fixedFinishNauticalMiles = distanceModel.fixedFinishDistanceMetres / 1_852
  const finishSpeed = distanceModel.finishPointOfSail === 'reach' ? reachSpeed : downwindSpeed
  const fixedFinishHours = fixedFinishNauticalMiles / finishSpeed
  const hoursPerFirstLegNauticalMile =
    distanceModel.closeHauledLegs / upwindSpeed +
    distanceModel.downwindLegs / downwindSpeed +
    distanceModel.reachLegs / reachSpeed
  const firstLegNauticalMiles = Math.max(0.1, (durationHours - fixedFinishHours) / hoursPerFirstLegNauticalMile)
  const closeHauledDistance = firstLegNauticalMiles * distanceModel.closeHauledLegs
  const reachDistance = firstLegNauticalMiles * distanceModel.reachLegs + (
    distanceModel.finishPointOfSail === 'reach' ? fixedFinishNauticalMiles : 0
  )
  const downwindDistance = firstLegNauticalMiles * distanceModel.downwindLegs + (
    distanceModel.finishPointOfSail === 'downwind' ? fixedFinishNauticalMiles : 0
  )
  const nauticalMiles = closeHauledDistance + reachDistance + downwindDistance
  const weightedSpeed = nauticalMiles / durationHours

  return {
    nauticalMiles,
    kilometres: nauticalMiles * 1.852,
    firstLegNauticalMiles,
    firstLegKilometres: firstLegNauticalMiles * 1.852,
    estimatedAverageSpeedKnots: weightedSpeed,
    legSpeedsKnots: {
      closeHauledVmg: upwindSpeed,
      reach: reachSpeed,
      downwindVmg: downwindSpeed,
    },
    legDistanceShare: {
      closeHauled: closeHauledDistance / nauticalMiles,
      reach: reachDistance / nauticalMiles,
      downwind: downwindDistance / nauticalMiles,
    },
    confidence: 'low',
  }
}
