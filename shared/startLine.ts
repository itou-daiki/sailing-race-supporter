import type { SupportedSailingClass } from './classPerformance.js'

export interface StartLineRecommendation {
  metres: number
  calculatedMetres: number
  participantCount: number
  hullLengthMetres: number
  multiplyingFactor: number
  windAllowance: 'standard' | 'strong' | 'heavy'
  minimumApplied: boolean
}

const HULL_LENGTH_METRES: Readonly<Record<SupportedSailingClass, number>> = {
  OP: 2.3,
  'ILCA 4': 4.23,
  'ILCA 6': 4.23,
  'ILCA 7': 4.23,
  '420': 4.2,
  '470': 4.7,
  スナイプ: 4.72,
}

export const DEFAULT_PARTICIPANT_COUNT = 30
export const MINIMUM_OPERATIONAL_START_LINE_METRES = 30

function normalizedClassName(className: string | undefined): SupportedSailingClass {
  return className && className in HULL_LENGTH_METRES
    ? className as SupportedSailingClass
    : '470'
}

export function normalizeParticipantCount(value: number | undefined): number {
  if (!Number.isFinite(value)) return DEFAULT_PARTICIPANT_COUNT
  return Math.min(300, Math.max(1, Math.round(value!)))
}

/**
 * World Sailing's fleet-racing guide uses:
 * number of boats × hull length × multiplying factor.
 * A 1.5 factor is specified for ILCA and 470-style dinghies, with a larger
 * factor permitted in strong winds or heavy seas. The wind steps below are
 * an explicit operational allowance; race officers retain the final decision.
 */
export function recommendedStartLine(
  className: string | undefined,
  participantCount: number | undefined,
  windSpeedKnots = 8,
): StartLineRecommendation {
  const sailingClass = normalizedClassName(className)
  const count = normalizeParticipantCount(participantCount)
  const wind = Number.isFinite(windSpeedKnots) ? Math.max(0, windSpeedKnots) : 8
  const windAllowance = wind >= 22 ? 'heavy' : wind >= 16 ? 'strong' : 'standard'
  const multiplyingFactor = windAllowance === 'heavy' ? 2 : windAllowance === 'strong' ? 1.7 : 1.5
  const hullLengthMetres = HULL_LENGTH_METRES[sailingClass]
  const calculatedMetres = count * hullLengthMetres * multiplyingFactor
  const minimumApplied = calculatedMetres < MINIMUM_OPERATIONAL_START_LINE_METRES

  return {
    metres: Math.round(Math.max(MINIMUM_OPERATIONAL_START_LINE_METRES, calculatedMetres)),
    calculatedMetres,
    participantCount: count,
    hullLengthMetres,
    multiplyingFactor,
    windAllowance,
    minimumApplied,
  }
}

export function recommendedStartLineLength(
  className: string | undefined,
  participantCount: number | undefined,
  windSpeedKnots = 8,
): number {
  return recommendedStartLine(className, participantCount, windSpeedKnots).metres
}
