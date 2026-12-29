import { encodeSharedCourse, sharedCourseFromHash } from '../src/courseShare'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PreEventCoursePlanner } from '../src/components/PreEventCoursePlanner'
import { recommendedCourseLength, totalLengthMetresFromFirstLeg } from '../src/course'

vi.mock('../src/coastClearance', () => ({
  assessCoastClearance: vi.fn().mockResolvedValue({ status: 'safe', minimumMetres: 300 }),
  findCoastClearSignalPosition: vi.fn(),
}))

afterEach(() => cleanup())

describe('PreEventCoursePlanner mobile navigation', () => {
  it('keeps manual edits when GPS replies late and applies a new fix only after confirmation', () => {
    const requests: PositionCallback[] = []
    const original = Object.getOwnPropertyDescriptor(navigator, 'geolocation')
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition: (success: PositionCallback) => requests.push(success),
      watchPosition: () => 1,
      clearWatch: vi.fn(),
    } })
    try {
      render(<PreEventCoursePlanner onIssueEvent={vi.fn()} onOpenEvents={vi.fn()} />)
      const longitude = screen.getByLabelText('本部船の経度')
      const request = () => fireEvent.click(screen.getByRole('button', { name: 'スマホの現在地を使う' }))
      const fix = { timestamp: Date.now(), coords: { longitude: 140.4321, latitude: 35.6789, accuracy: 12 } } as GeolocationPosition
      request()
      fireEvent.change(longitude, { target: { value: '139.123' } })
      act(() => requests[0](fix))
      expect(longitude).toHaveValue(139.123)
      expect(screen.queryByText('この位置に変更')).toBeNull()
      request()
      act(() => requests[1](fix))
      expect(longitude).toHaveValue(139.123)
      expect(screen.getByText(/精度の目安 ±12 m/)).toBeVisible()
      expect(screen.getByRole('button', { name: 'コースだけを共有' })).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'この位置に変更' }))
      expect(longitude).toHaveValue(140.4321)
      expect(screen.getByLabelText('本部船の緯度')).toHaveValue(35.6789)
    } finally {
      cleanup()
      if (original) Object.defineProperty(navigator, 'geolocation', original)
      else Reflect.deleteProperty(navigator, 'geolocation')
    }
  })

  it('places course sharing beside event issuance in the mobile action footer', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { configurable: true, value: share })
    const { container } = render(<PreEventCoursePlanner onIssueEvent={vi.fn()} onOpenEvents={vi.fn()} />)
    const footer = container.querySelector('.pre-event-mobile-action')

    expect(footer).not.toBeNull()
    const buttons = within(footer as HTMLElement).getAllByRole('button')
    expect(buttons).toHaveLength(2)
    expect(buttons[0]).toHaveAccessibleName('コースだけを共有')
    expect(buttons[1]).toHaveAccessibleName('大会URLを発行')

    fireEvent.click(buttons[0])
    await waitFor(() => expect(share).toHaveBeenCalledWith(expect.objectContaining({
      title: 'O2 コース設定',
      url: expect.stringContaining('#course='),
    })))
    expect(sharedCourseFromHash(new URL(share.mock.calls[0][0].url).hash)?.marks).toEqual({})
  })

  it('separates the setup into course, position, and wind panels while keeping issuance available', async () => {
    const onIssueEvent = vi.fn()
    const { container } = render(
      <PreEventCoursePlanner onIssueEvent={onIssueEvent} onOpenEvents={vi.fn()} />,
    )

    const coursePanel = container.querySelector('[data-mobile-panel="course"]')
    const positionPanel = container.querySelector('[data-mobile-panel="position"]')
    const windPanel = container.querySelector('[data-mobile-panel="wind"]')

    expect(coursePanel).toHaveClass('is-mobile-active')
    expect(positionPanel).not.toHaveClass('is-mobile-active')

    fireEvent.click(within(screen.getByRole('navigation', { name: '設定する項目' })).getByRole('button', { name: /本部船.*位置/u }))
    expect(coursePanel).not.toHaveClass('is-mobile-active')
    expect(positionPanel).toHaveClass('is-mobile-active')

    fireEvent.click(screen.getByRole('button', { name: /風・長さ.*推奨値/u }))
    expect(positionPanel).not.toHaveClass('is-mobile-active')
    expect(windPanel).toHaveClass('is-mobile-active')

    fireEvent.change(screen.getByRole('spinbutton', { name: '風速（kt）' }), { target: { value: '4' } })
    expect(screen.getByLabelText('現在の設定概要')).toHaveTextContent('350°T・4.0kt')
    expect(screen.getByLabelText('現在の設定概要')).toHaveTextContent('基準点→1マーク')

    const issueButton = screen.getAllByRole('button', { name: '大会URLを発行' }).at(-1)!
    expect(issueButton).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'この設定を全マークに反映' }))
    // After applying the distance the footer replaces the apply action.
    // Wait for the asynchronous clearance check on that new button.
    const footer = within(container.querySelector<HTMLElement>('.pre-event-mobile-action')!)
    const issueAfterApply = footer.getByRole('button', { name: '大会URLを発行' })
    await waitFor(() => expect(issueAfterApply).toBeEnabled(), { timeout: 10_000 })
    fireEvent.click(issueAfterApply)
    expect(onIssueEvent).toHaveBeenCalledWith(expect.objectContaining({
      className: '470',
      courseCode: 'O2',
      windSpeed: 4,
      participantCount: 30,
      finishLineMode: 'separate',
    }))
    expect(onIssueEvent.mock.calls[0][0].targetLengthMetres).toBeCloseTo(
      recommendedCourseLength('470', 4, undefined, 'O2').kilometres * 1_000,
      8,
    )
  })

  it('updates the recommended start line and issued plan from participant count', async () => {
    const onIssueEvent = vi.fn()
    const { container } = render(<PreEventCoursePlanner onIssueEvent={onIssueEvent} onOpenEvents={vi.fn()} />)
    const participantInput = within(container).getByRole('spinbutton', { name: '参加艇数' })

    expect(within(container).getByText('推奨スタートライン 212 m')).toBeInTheDocument()
    fireEvent.change(participantInput, { target: { value: '12' } })
    expect(within(container).getByText('推奨スタートライン 85 m')).toBeInTheDocument()

    const issueButton = within(container).getAllByRole('button', { name: '大会URLを発行' }).at(-1)!
    await waitFor(() => expect(issueButton).toBeEnabled())
    fireEvent.click(issueButton)
    expect(onIssueEvent).toHaveBeenCalledWith(expect.objectContaining({ participantCount: 12 }))
  })

  it('offers a practice finish that reuses RC with one F mark and no FIN boat', async () => {
    const onIssueEvent = vi.fn()
    const { container } = render(<PreEventCoursePlanner onIssueEvent={onIssueEvent} onOpenEvents={vi.fn()} />)

    fireEvent.click(within(container).getByRole('radio', { name: '本船兼用（RC＋F）' }))
    expect(within(container).getByText('練習向け・FIN艇不要')).toBeInTheDocument()
    expect(within(container).getByText('RCから風下へFマークを置き、緑のフィニッシュラインを作ります。')).toBeInTheDocument()
    fireEvent.click(within(container).getByRole('button', { name: 'この設定を全マークに反映' }))

    const issueButton = within(container).getAllByRole('button', { name: '大会URLを発行' }).at(-1)!
    await waitFor(() => expect(issueButton).toBeEnabled())
    fireEvent.click(issueButton)
    expect(onIssueEvent).toHaveBeenCalledWith(expect.objectContaining({ finishLineMode: 'shared-rc' }))
  })

  it('lets the host enter a custom trapezoid finish distance and includes it in issuance', async () => {
    const onIssueEvent = vi.fn()
    const { container } = render(<PreEventCoursePlanner onIssueEvent={onIssueEvent} onOpenEvents={vi.fn()} />)

    fireEvent.click(within(container).getByRole('radio', { name: /手動で指定/u }))
    fireEvent.change(within(container).getByRole('spinbutton', { name: '3マークからフィニッシュまでの距離' }), {
      target: { value: '463' },
    })
    expect(within(container).getByText(/約463 m先/u)).toBeInTheDocument()
    fireEvent.click(within(container).getByRole('radio', { name: '本船兼用（RC＋F）' }))
    fireEvent.click(within(container).getByRole('radio', { name: '別に設置（FIN艇＋F）' }))
    expect(within(container).getByRole('spinbutton', { name: '3マークからフィニッシュまでの距離' })).toHaveValue(463)
    fireEvent.click(within(container).getByRole('button', { name: 'この設定を全マークに反映' }))

    const issueButton = within(container).getAllByRole('button', { name: '大会URLを発行' }).at(-1)!
    await waitFor(() => expect(issueButton).toBeEnabled())
    fireEvent.click(issueButton)
    expect(onIssueEvent).toHaveBeenCalledWith(expect.objectContaining({
      finishLineMode: 'separate',
      finishDistanceMetres: 0.25 * 1_852,
    }))
  })

  it('switches between a custom target time and the class wind-speed standard', async () => {
    const onIssueEvent = vi.fn()
    const { container } = render(<PreEventCoursePlanner onIssueEvent={onIssueEvent} onOpenEvents={vi.fn()} />)
    const targetMinutes = within(container).getByRole('spinbutton', { name: '目標レース時間（分）' })

    fireEvent.change(targetMinutes, { target: { value: '65' } })
    expect(targetMinutes).toHaveValue(65)
    expect(within(container).getByText('目標時間に合わせる')).toBeInTheDocument()
    expect(within(container).getByText('未反映です。上の反映ボタンを押すと地図と全マークが更新されます。')).toBeInTheDocument()
    fireEvent.click(within(container).getByRole('button', { name: 'この設定を全マークに反映' }))

    fireEvent.click(within(container).getByRole('radio', { name: '風速の標準' }))
    expect(within(container).queryByRole('spinbutton', { name: '目標レース時間（分）' })).not.toBeInTheDocument()
    expect(within(container).getByText('艇種・風速の標準値を使う')).toBeInTheDocument()
    expect(within(container).getByText('50分')).toBeInTheDocument()
    fireEvent.click(within(container).getByRole('button', { name: 'この設定を全マークに反映' }))

    const issueButton = within(container).getAllByRole('button', { name: '大会URLを発行' }).at(-1)!
    await waitFor(() => expect(issueButton).toBeEnabled())
    fireEvent.click(issueButton)
    expect(onIssueEvent).toHaveBeenCalledWith(expect.objectContaining({ targetMinutes: 50 }))
  })

  it('keeps an edited first-leg length pending until apply and can restore the default', async () => {
    const onIssueEvent = vi.fn()
    const { container } = render(<PreEventCoursePlanner onIssueEvent={onIssueEvent} onOpenEvents={vi.fn()} />)
    fireEvent.click(within(container).getByRole('radio', { name: '1マーク距離を入力' }))
    const firstLegInput = within(container).getByRole('spinbutton', { name: '1マークまでの距離（m）' })
    const issueButton = within(container).getAllByRole('button', { name: '大会URLを発行' }).at(-1)!
    expect(within(container).getByRole('button', { name: '変更を全マークに反映' })).toBeInTheDocument()

    fireEvent.change(firstLegInput, { target: { value: '1500' } })
    expect(within(container).getByText('未反映です。上の反映ボタンを押すと地図と全マークが更新されます。')).toBeInTheDocument()
    expect(within(container).getByLabelText('現在の設定概要')).not.toHaveTextContent('基準点→1マーク1,500m')
    expect(issueButton).toBeDisabled()

    fireEvent.click(within(container).getByRole('button', { name: 'この設定を全マークに反映' }))
    expect(within(container).queryByRole('button', { name: '変更を全マークに反映' })).not.toBeInTheDocument()
    expect(within(container).getByLabelText('現在の設定概要')).toHaveTextContent('基準点→1マーク1,500m')
    expect(within(container).getByRole('region', { name: 'トラペゾイドの設標寸法' })).toHaveTextContent('1–41,500m')
    expect(within(container).getByRole('region', { name: 'トラペゾイドの設標寸法' })).toHaveTextContent('Start–493m')
    await waitFor(() => expect(issueButton).toBeEnabled())
    fireEvent.click(issueButton)
    expect(onIssueEvent).toHaveBeenCalledOnce()
    expect(onIssueEvent.mock.calls[0][0].targetLengthMetres).toBeCloseTo(
      totalLengthMetresFromFirstLeg(1_500, 'O2', '470', 8, 'separate', 0.15 * 1_852),
      6,
    )

    fireEvent.change(firstLegInput, { target: { value: '1200' } })
    fireEvent.click(within(container).getByRole('button', { name: 'デフォルトに戻す' }))
    const recommendation = recommendedCourseLength('470', 8, 50, 'O2')
    expect(within(container).getByRole('radio', { name: '目標時間から' })).toBeChecked()
    expect(within(container).queryByRole('spinbutton', { name: '1マークまでの距離（m）' })).not.toBeInTheDocument()
    expect(within(container).getByLabelText('現在の設定概要')).toHaveTextContent(`基準点→1マーク${Math.round(recommendation.firstLegKilometres * 1_000).toLocaleString('ja-JP')}m`)
  })

  it('shows total distance and expected race time before applying a 1-mark distance', () => {
    const { container } = render(<PreEventCoursePlanner onIssueEvent={vi.fn()} onOpenEvents={vi.fn()} />)
    fireEvent.click(within(container).getByRole('radio', { name: '1マーク距離を入力' }))
    const firstLegInput = within(container).getByRole('spinbutton', { name: '1マークまでの距離（m）' })

    fireEvent.change(firstLegInput, { target: { value: '900' } })

    expect(within(container).getByRole('radio', { name: '1マーク距離を入力' })).toBeChecked()
    expect(within(container).getByText(/総航程 約4,238m・見込み 約/u)).toBeInTheDocument()
  })
})

describe('course planning safeguards', () => {
  it.each([
    ['本部船の経度', ''], ['本部船の緯度', '86'], ['参加艇数', '0'],
    ['風速（kt）', '-1'], ['風速（kt）', '0'], ['風向（°T）', '360'], ['目標レース時間（分）', '0'],
  ])('blocks sharing and issuance for an invalid %s (%s)', async (name, value) => {
    render(<PreEventCoursePlanner onIssueEvent={vi.fn()} onOpenEvents={vi.fn()} />)
    const issue = screen.getAllByRole('button', { name: '大会URLを発行' })[0]
    await waitFor(() => expect(issue).toBeEnabled())
    const input = screen.getByRole('spinbutton', { name })
    const original = (input as HTMLInputElement).value
    fireEvent.change(input, { target: { value } })
    expect(input).toBeInvalid()
    expect(screen.getByRole('button', { name: '設定コースを共有' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'コースだけを共有' })).toBeDisabled()
    expect(issue).toBeDisabled()
    fireEvent.change(input, { target: { value: original } })
    await waitFor(() => expect(issue).toBeEnabled())
  })

  it('only shares a valid manual distance after it has been applied', () => {
    render(<PreEventCoursePlanner onIssueEvent={vi.fn()} onOpenEvents={vi.fn()} />)
    const share = screen.getByRole('button', { name: '設定コースを共有' })
    fireEvent.click(screen.getByRole('radio', { name: '1マーク距離を入力' }))
    const distance = screen.getByRole('spinbutton', { name: '1マークまでの距離（m）' })
    fireEvent.change(distance, { target: { value: '900.5' } })
    const apply = screen.getByRole('button', { name: 'この設定を全マークに反映' })
    expect(apply).toBeDisabled()
    fireEvent.change(distance, { target: { value: '901' } })
    expect(share).toBeDisabled()
    fireEvent.click(apply)
    expect(share).toBeEnabled()
  })

  it('keeps shared positions separate from the saved log and preserves custom metres', () => {
    const setItem = vi.fn()
    const storage = vi.spyOn(window, 'localStorage', 'get').mockReturnValue({
      getItem: () => '{"O2:1":[131,33]}', setItem,
    } as unknown as Storage)
    const hash = encodeSharedCourse({
      version: 1, className: '470', courseCode: 'O2', signalBoatPosition: [131.52, 33.27],
      windDirection: 0, windSpeed: 8, lowerGate: true, finishLineMode: 'separate',
      finishDistanceMetres: 333, targetLengthMetres: 5_400, targetMinutes: 50,
      distanceBasis: 'target-time', marks: { '1': [131.53, 33.29] },
    })
    const previousUrl = window.location.href
    try {
      window.history.replaceState(null, '', '#course=' + hash)
      render(<PreEventCoursePlanner onIssueEvent={vi.fn()} onOpenEvents={vi.fn()} />)
      expect(setItem).not.toHaveBeenCalled()
      expect(screen.getByRole('spinbutton', { name: '3マークからフィニッシュまでの距離' })).toHaveValue(333)
    } finally {
      storage.mockRestore()
      window.history.replaceState(null, '', previousUrl)
    }
  })
})
