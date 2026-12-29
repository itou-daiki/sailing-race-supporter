import { useEffect, useState } from 'react'
import type { SharedCoursePayload } from './courseShare'
import { deviceStorage } from './deviceStorage'

type Revision = NonNullable<SharedCoursePayload['revision']>

function key(series: string) {
  return 'srs:course-revision:' + series
}

function highestSeen(series: string) {
  const value = Number(deviceStorage.getItem(key(series)))
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

function remember({ series, number }: Revision) {
  if (number > highestSeen(series)) deviceStorage.setItem(key(series), String(number))
}

export function revisionLabel(revision: Revision) {
  return `${revision.series} 第${revision.number}版`
}

// Only the original planning session advances a series. Editing a received
// snapshot starts a separate series, so two boats cannot both issue its v2.
export function useCourseRevision(received: Revision | undefined, layout: string) {
  const [last, setLast] = useState<{ layout: string; revision: Revision }>()
  const [seen, setSeen] = useState(() => received ? highestSeen(received.series) : 0)
  useEffect(() => {
    if (!received) return
    remember(received)
    const update = () => setSeen(Math.max(received.number, highestSeen(received.series)))
    window.addEventListener('storage', update)
    window.addEventListener('pageshow', update)
    return () => {
      window.removeEventListener('storage', update)
      window.removeEventListener('pageshow', update)
    }
  }, [received])

  function nextRevision(): Revision {
    if (last) {
      if (last.layout === layout) return last.revision
      return { series: last.revision.series, number: last.revision.number + 1 }
    }
    const series = Array.from(crypto.getRandomValues(new Uint8Array(4)), byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase()
    return { series, number: 1 }
  }

  function shared(revision: Revision) {
    remember(revision)
    setLast({ layout, revision })
  }

  return {
    current: last?.layout === layout ? last.revision : undefined,
    previous: last?.revision,
    newer: received && seen > received.number ? seen : undefined,
    nextRevision,
    shared,
  }
}
