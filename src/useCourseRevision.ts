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

// All crews read back the same wall time, even on devices in different zones.
// Only the series and number determine ordering, never the sender's clock.
const tokyo = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

export function revisionLabel(revision?: Revision) {
  const id = revision ? `ID ${revision.series} 第${revision.number}版` : '版番号なし'
  const time = revision?.createdAt ? `作成 ${tokyo.format(revision.createdAt)} JST` : '作成時刻不明'
  return `${id}\n${time}`
}

// Only the original planning session advances a series. Editing a received
// snapshot starts a separate series, so two boats cannot both issue its v2.
export function useCourseRevision(received: Revision | undefined, layout: string) {
  const [last, setLast] = useState<{ layout: string; revision: Revision }>()
  const [seen, setSeen] = useState(() => received ? highestSeen(received.series) : 0)
  useEffect(() => {
    if (!received) return
    remember(received)
    const update = () => {
      const highest = highestSeen(received.series)
      setSeen(previous => Math.max(previous, highest))
    }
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
      return { series: last.revision.series, number: last.revision.number + 1, createdAt: Date.now() }
    }
    const series = Array.from(crypto.getRandomValues(new Uint8Array(4)), byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase()
    return { series, number: 1, createdAt: Date.now() }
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
