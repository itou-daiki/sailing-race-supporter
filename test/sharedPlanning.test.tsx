import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PreEventCoursePlanner } from '../src/components/PreEventCoursePlanner'
import { sharedCourseFromHash } from '../src/courseShare'

vi.mock('../src/coastClearance', () => ({
  assessCoastClearance: vi.fn().mockResolvedValue({ status: 'unavailable' }),
  findCoastClearSignalPosition: vi.fn(),
}))

const originalShare = Object.getOwnPropertyDescriptor(navigator, 'share')
const originalLocation = Object.getOwnPropertyDescriptor(navigator, 'geolocation')
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  if (originalLocation) Object.defineProperty(navigator, 'geolocation', originalLocation)
  else Reflect.deleteProperty(navigator, 'geolocation')
  window.history.replaceState(null, '', '/')
  window.localStorage?.clear()
  if (originalShare) Object.defineProperty(navigator, 'share', originalShare)
  else Reflect.deleteProperty(navigator, 'share')
  vi.restoreAllMocks()
})

function planner() {
  render(<PreEventCoursePlanner onIssueEvent={vi.fn()} onOpenEvents={vi.fn()} />)
}

function openLink(url: string) {
  window.history.replaceState(null, '', url)
  act(() => { window.dispatchEvent(new HashChangeEvent('hashchange')) })
}

const button = (name: string) => screen.getByText(name, { selector: 'button' })
const wind = () => screen.getByLabelText('風向（°T）')
const setWind = (value: string) => fireEvent.change(wind(), { target: { value } })

it('compares planned shifts through north, including the stationary committee boat, without GPS', () => {
  planner()
  setWind('355')
  fireEvent.click(button('＋5°'))
  expect(wind()).toHaveValue(0)
  const comparison = screen.getByLabelText('風向変更による予定位置の差')
  expect(comparison).toHaveTextContent('350°T → 000°T')
  expect(comparison).toHaveTextContent('RC移動なし')
  expect(comparison).toHaveTextContent(/PIN\d{3}°T37 m/)
  fireEvent.click(button('350°Tに戻す'))
  expect(wind()).toHaveValue(350)
  expect(screen.queryByLabelText('風向変更による予定位置の差')).toBeNull()
})

it('switches snapshots in the same tab, warns on an older link and only edits a copy', async () => {
  const links: string[] = []
  Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ url }: ShareData) => links.push(url!) })
  planner()
  const share = async () => {
    await act(async () => { fireEvent.click(button('設定コースを共有')) })
    return links.at(-1)!
  }
  const first = await share()
  setWind('10')
  const second = await share()
  expect(sharedCourseFromHash(new URL(second).hash)?.windDirection).toBe(10)
  expect(await share()).toBe(second)
  openLink(second)
  openLink(first)
  expect(wind()).toHaveValue(350)
  expect(wind()).toBeDisabled()
  expect(screen.getByText(/旧版.*第2版/)).toBeVisible()
  expect(button('設定コースを共有')).toBeDisabled()
  openLink(second)
  expect(wind()).toHaveValue(10)
  expect(screen.queryByText(/旧版/)).toBeNull()
  expect(await share()).toBe(second)
  fireEvent.click(button('コピーを編集'))
  setWind('20')
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  openLink(first)
  expect(confirm).toHaveBeenCalledOnce()
  expect(window.location.href).toBe(second)
  expect(wind()).toHaveValue(20)
  const copy = await share()
  expect(copy).not.toBe(second)
  fireEvent.click(button('元の版に戻る'))
  expect(wind()).toHaveValue(10)
})

it('only watches on demand and rejects delayed, stale or inaccurate fixes before recording', () => {
  vi.useFakeTimers()
  let receive: PositionCallback
  const watchPosition = vi.fn((cb: PositionCallback) => { receive = cb; return 12 })
  const clearWatch = vi.fn()
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition, clearWatch } })
  planner()
  expect(watchPosition).not.toHaveBeenCalled()
  const picker = screen.getByLabelText('地図のマークを選ぶ')
  const firstMark = screen.getByRole('option', { name: /^1 / })
  fireEvent.change(picker, { target: { value: firstMark.getAttribute('value') } })
  fireEvent.click(button('ここに行く'))
  const report = (age: number, accuracy: number) => act(() => receive({
    timestamp: Date.now() - age,
    coords: { longitude: 131.522, latitude: 33.278, accuracy },
  } as GeolocationPosition))
  const record = button('現在地で打つ')
  report(120_000, 95)
  expect(record).toBeDisabled()
  expect(screen.getByText(/古い位置/)).toBeVisible()
  report(0, 95)
  expect(record).toBeDisabled()
  expect(screen.getByText(/精度不良/)).toBeVisible()
  act(() => { vi.advanceTimersByTime(1000) })
  report(0, 8)
  expect(record).toBeEnabled()
  report(120_000, 8)
  expect(record).toBeEnabled()
  act(() => { vi.advanceTimersByTime(31_000) })
  expect(record).toBeDisabled()
  expect(screen.queryByText(/あと .* m/)).toBeNull()
  fireEvent.click(button('案内を終了'))
  expect(clearWatch).toHaveBeenCalledWith(12)
  report(0, 8)
  expect(record).toBeDisabled()
})
