import { useState } from 'react'

// An async submission may finish after the operator has switched races.
export function useRaceField<T>(raceId: string, initial: T) {
  const [values, setValues] = useState<Record<string, T>>({})
  function change(value: T | undefined) {
    setValues((previous) => {
      const next = { ...previous }
      if (value === undefined) delete next[raceId]
      else next[raceId] = value
      return next
    })
  }
  return [values[raceId] ?? initial, change] as const
}
