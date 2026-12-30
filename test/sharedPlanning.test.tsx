import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PreEventCoursePlanner } from '../src/components/PreEventCoursePlanner'
import { buildSharedCourseUrl, sharedCourseFromHash, type SharedCoursePayload } from '../src/courseShare'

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

const shared: SharedCoursePayload = {
  version: 1, className: 'ILCA 6', courseCode: 'L3', windDirection: 62, windSpeed: 8,
  signalBoatPosition: [135.12345, 34.5678], lowerGate: true, finishLineMode: 'separate',
  targetLengthMetres: 6690, targetMinutes: 50, distanceBasis: 'target-time', marks: {},
}

function selectMark(label: string) {
  const picker = screen.getByLabelText('地図のマークを選ぶ')
  const option = screen.getByRole('option', { name: new RegExp('^' + label + ' ') })
  fireEvent.change(picker, { target: { value: option.getAttribute('value') } })
}

it('keeps the link creation time across reshares and never substitutes the time of opening', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-30T00:03:09Z'))
  const links: ShareData[] = []
  Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: ShareData) => links.push(data) })
  planner()
  const share = async () => {
    await act(async () => { fireEvent.click(button('設定コースを共有')) })
    return links.at(-1)!
  }
  const first = await share()
  expect(first.text).toContain('2026/12/30 09:03:09 JST')
  expect(screen.getByText(/第1版.*09:03:09 JST/)).toBeVisible()
  vi.setSystemTime(new Date('2026-12-30T00:18:12Z'))
  expect((await share()).url).toBe(first.url)
  setWind('65')
  const second = await share()
  expect(second.text).toMatch(/第2版\s+作成 2026\/12\/30 09:18:12 JST/)
  openLink(first.url!)
  expect(screen.getByText(/第1版.*09:03:09 JST/)).toBeVisible()
  openLink(buildSharedCourseUrl(window.location.href, shared))
  expect(screen.getByText(/版番号なし.*作成時刻不明/)).toBeVisible()
  expect(screen.getByText(/最新版未確認.*設置保留/)).toBeVisible()
})

it('holds on first receipt, never treats reconnect or a matching course name as proof and stops stale guidance', () => {
  const watchPosition = vi.fn(() => 42)
  const clearWatch = vi.fn()
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition, clearWatch } })
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const series = 'ABCD1234'
  const first = buildSharedCourseUrl(window.location.href, { ...shared, revision: { series, number: 1 } })
  openLink(first)
  planner()
  expect(screen.getByText(/ABCD1234 第1版.*作成時刻不明/)).toBeVisible()
  expect(screen.getByText(/オフライン/)).toBeVisible()
  expect(screen.getByText(/最新版未確認.*設置保留/)).toBeVisible()
  online.mockReturnValue(true)
  act(() => { window.dispatchEvent(new Event('online')) })
  expect(screen.queryByText(/オフライン/)).toBeNull()
  expect(screen.getByText(/最新版未確認.*設置保留/)).toBeVisible()
  selectMark('1')
  expect(watchPosition).not.toHaveBeenCalled()
  expect(screen.getByText(/本部船.*予定/)).toBeVisible()
  fireEvent.click(button('本部と照合済み・案内開始'))
  expect(watchPosition).toHaveBeenCalledOnce()
  const receive = (id: string) => act(() => {
    window.localStorage.setItem('srs:course-revision:' + id, '2')
    window.dispatchEvent(new StorageEvent('storage'))
  })
  receive('1234ABCD')
  expect(clearWatch).not.toHaveBeenCalled()
  receive(series)
  expect(clearWatch).toHaveBeenCalledWith(42)
  expect(screen.getByText(/旧版.*第2版/)).toBeVisible()
  expect(button('旧版のため案内停止')).toBeDisabled()
  expect(button('設定コースを共有')).toBeDisabled()
  act(() => {
    window.localStorage.clear()
    window.dispatchEvent(new Event('pageshow'))
  })
  expect(button('旧版のため案内停止')).toBeDisabled()
  fireEvent.click(button('コピーを編集'))
  expect(watchPosition).toHaveBeenCalledOnce()
  expect(button('ここに行く')).toBeEnabled()
})

it('distinguishes an identically named course with its own RC and numbering, even with a later timestamp', () => {
  const first = buildSharedCourseUrl(window.location.href, {
    ...shared, revision: { series: '11112222', number: 3, createdAt: Date.UTC(2026, 10, 12, 1) },
  })
  openLink(first)
  planner()
  expect(screen.getByLabelText('現在の設定概要')).toHaveTextContent('基準点→1マーク')
  selectMark('1')
  expect(screen.getByLabelText('本部船からの照合')).toHaveTextContent('E135°07.4070′')
  openLink(buildSharedCourseUrl(window.location.href, {
    ...shared, signalBoatPosition: [135.14, 34.5678],
    revision: { series: '33334444', number: 1, createdAt: Date.UTC(2026, 10, 12, 2) },
  }))
  expect(screen.getByText(/ID 33334444 第1版/)).toBeVisible()
  expect(screen.getByText(/前の図と別ID/)).toBeVisible()
  expect(screen.getByText(/最新版未確認.*設置保留/)).toBeVisible()
  expect(screen.queryByText(/旧版/)).toBeNull()
  selectMark('1')
  expect(screen.getByLabelText('本部船からの照合')).toHaveTextContent('E135°08.4000′')
})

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

it('uses only marks on the displayed course when reading the route after removing the gate', () => {
  planner()
  fireEvent.click(screen.getByRole('radio', { name: /なし（単一マーク）/ }))
  expect(screen.queryByText(/3S\/3P/)).toBeNull()
  expect(screen.getByLabelText('回航順')).toHaveTextContent('Start → 1 → 2 → 3 → 2 → 3 → Finish')
  expect(screen.getByRole('option', { name: /^3 / })).toBeInTheDocument()
})

const manualLength = () => screen.getByLabelText('1マークまでの距離（m）')
const editLength = (value: string) => fireEvent.change(manualLength(), { target: { value } })
const applyLength = () => fireEvent.click(button('この設定を全マークに反映'))

function startManualPlan() {
  planner()
  fireEvent.click(screen.getByRole('radio', { name: '1マーク距離を入力' }))
  editLength('1460')
  applyLength()
}

it('withholds the old RC readback and guidance until the selected mark is recalculated', () => {
  startManualPlan()
  selectMark('1')
  const original = screen.getByLabelText('本部船からの照合').textContent
  editLength('90')
  expect(screen.queryByLabelText('本部船からの照合')).toBeNull()
  expect(screen.queryByText('ここに行く')).toBeNull()
  expect(screen.queryByText('現在地で打つ')).toBeNull()
  expect(screen.queryByText(/ハンディGPS形式/)).toBeNull()
  editLength('845')
  expect(screen.getByText('距離は未反映。図は変更前の距離です。')).toBeVisible()
  expect(screen.getByLabelText('1の設置保留')).toHaveTextContent(/1,460 m.*845 m/)
  expect(screen.queryByLabelText('本部船からの照合')).toBeNull()
  fireEvent.click(button('距離の変更を取り消す'))
  expect(manualLength()).toHaveValue(1460)
  expect(screen.getByLabelText('本部船からの照合').textContent).toBe(original)
  editLength('845')
  applyLength()
  expect(screen.getByLabelText('本部船からの照合').textContent).not.toBe(original)
  expect(button('ここに行く')).toBeEnabled()
})

it('stops the watch on edits, ignores late fixes and requires a new start even after a correction', () => {
  let receive: PositionCallback
  const watchPosition = vi.fn((cb: PositionCallback) => { receive = cb; return 3 })
  const clearWatch = vi.fn()
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition, clearWatch } })
  startManualPlan()
  selectMark('1')
  const fix = () => act(() => receive({ timestamp: Date.now(), coords: { longitude: 0, latitude: 0, accuracy: 4 } } as GeolocationPosition))
  fireEvent.click(button('ここに行く'))
  fix()
  expect(button('現在地で打つ')).toBeEnabled()
  editLength('790')
  expect(clearWatch).toHaveBeenCalledWith(3)
  applyLength()
  fix()
  expect(button('現在地で打つ')).toBeDisabled()
  expect(watchPosition).toHaveBeenCalledOnce()
  fireEvent.click(button('ここに行く'))
  setWind('360')
  expect(screen.queryByText('案内を終了')).toBeNull()
  expect(clearWatch).toHaveBeenCalledTimes(2)
  setWind('350')
  expect(button('ここに行く')).toBeEnabled()
  fireEvent.click(button('ここに行く'))
  setWind('17')
  expect(clearWatch).toHaveBeenCalledTimes(3)
  expect(button('ここに行く')).toBeEnabled()
})

it('reports a cancelled retry separately from the last successful revision', async () => {
  const share = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'share', { configurable: true, value: share })
  planner()
  const send = async () => act(async () => { fireEvent.click(button('設定コースを共有')) })
  const cancel = async () => {
    share.mockRejectedValueOnce(new DOMException('cancel', 'AbortError'))
    await send()
  }
  await send()
  await cancel()
  expect(screen.queryByText(/共有操作が完了/)).toBeNull()
  expect(screen.getByText(/第1版.*取り消/)).toBeVisible()
  setWind('22')
  await cancel()
  expect(screen.getByText(/未共有.*取り消/)).toBeVisible()
  await send()
  expect(screen.getByText(/第2版.*共有操作が完了/)).toBeVisible()
  expect(share.mock.calls[1][0].url).toEqual(share.mock.calls[0][0].url)
})

it('retains a single set of Dit-Lab controls through shared and invalid course links', () => {
  planner()
  for (const url of ['/', buildSharedCourseUrl(window.location.href, shared), '/#course=broken']) {
    openLink(url)
    expect(document.querySelectorAll('[data-dit-logo]')).toHaveLength(1)
    expect(document.querySelector('header [data-dit-logo] img')).toHaveAttribute('src', '/dit-lab.svg')
    expect(document.querySelectorAll('[data-dit-theme-toggle]')).toHaveLength(1)
    expect(document.querySelector('header [data-dit-theme-toggle]')).toHaveAccessibleName('ダークモード')
    expect(document.querySelector('header [data-dit-credit="header"]')).toHaveTextContent('Created by Dit-Lab,(Daiki ITO)')
    expect(document.querySelector('footer [data-dit-credit="footer"]')).toHaveTextContent('Created by Dit-Lab,(Daiki ITO)')
    expect(screen.getAllByText('Created by Dit-Lab,(Daiki ITO)')).toHaveLength(2)
  }
  expect(screen.getByText('共有コースを開けません')).toBeVisible()
})
