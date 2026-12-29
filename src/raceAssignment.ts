export interface AssignmentScope {
  raceAreaId?: string
  markId?: string
  committeeBoatId?: string
}

export function raceAssignment(scopes: readonly AssignmentScope[], areaId: string | undefined, markIds: string[]) {
  const matching = scopes.filter((scope) => (!scope.raceAreaId || scope.raceAreaId === areaId)
    && (!scope.markId || markIds.includes(scope.markId)))
  return {
    boatId: matching.find((scope) => scope.committeeBoatId)?.committeeBoatId,
    markIds: matching.flatMap((scope) => scope.markId ? [scope.markId] : []),
  }
}
