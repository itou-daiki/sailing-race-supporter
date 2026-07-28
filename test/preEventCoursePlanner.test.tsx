import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PreEventCoursePlanner } from '../src/components/PreEventCoursePlanner'
import { recommendedCourseLength, totalLengthMetresFromFirstLeg } from '../src/course'

vi.mock('../src/coastClearance', () => ({
  assessCoastClearance: vi.fn().mockResolvedValue({ status: 'safe', minimumMetres: 300 }),
  findCoastClearSignalPosition: vi.fn(),
}))

afterEach(() => cleanup())

describe('PreEventCoursePlanner mobile navigation', () => {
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
    expect(screen.getByLabelText('現在の設定概要')).toHaveTextContent('第1レグ')

    const issueButton = screen.getAllByRole('button', { name: '大会URLを発行' }).at(-1)!
    await waitFor(() => expect(issueButton).toBeEnabled())
    fireEvent.click(issueButton)
    expect(onIssueEvent).toHaveBeenCalledWith(expect.objectContaining({
      className: '470',
      courseCode: 'O2',
      windSpeed: 4,
      participantCount: 30,
      finishLineMode: 'separate',
      targetLengthMetres: Number(recommendedCourseLength('470', 4, undefined, 'O2').kilometres.toFixed(2)) * 1_000,
    }))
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
      target: { value: '0.25' },
    })
    expect(within(container).getByText(/0\.25 NM（約463 m）先/u)).toBeInTheDocument()
    fireEvent.click(within(container).getByRole('radio', { name: '本船兼用（RC＋F）' }))
    fireEvent.click(within(container).getByRole('radio', { name: '別に設置（FIN艇＋F）' }))
    expect(within(container).getByRole('spinbutton', { name: '3マークからフィニッシュまでの距離' })).toHaveValue(0.25)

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
    expect(within(container).getByText(/目標時間 65分/u)).toBeInTheDocument()

    fireEvent.click(within(container).getByRole('radio', { name: '風速から標準距離' }))
    expect(targetMinutes).toBeDisabled()
    expect(targetMinutes).toHaveValue(50)

    const issueButton = within(container).getAllByRole('button', { name: '大会URLを発行' }).at(-1)!
    await waitFor(() => expect(issueButton).toBeEnabled())
    fireEvent.click(issueButton)
    expect(onIssueEvent).toHaveBeenCalledWith(expect.objectContaining({ targetMinutes: 50 }))
  })

  it('keeps an edited first-leg length pending until apply and can restore the default', async () => {
    const onIssueEvent = vi.fn()
    const { container } = render(<PreEventCoursePlanner onIssueEvent={onIssueEvent} onOpenEvents={vi.fn()} />)
    const firstLegInput = within(container).getByRole('spinbutton', { name: '第1レグの長さ（km）' })
    const issueButton = within(container).getAllByRole('button', { name: '大会URLを発行' }).at(-1)!

    fireEvent.change(firstLegInput, { target: { value: '1.50' } })
    expect(within(container).getByText('まだ地図へ反映していません。反映ボタンを押してください。')).toBeInTheDocument()
    expect(within(container).getByLabelText('現在の設定概要')).not.toHaveTextContent('第1レグ1.50km')
    expect(issueButton).toBeDisabled()

    fireEvent.click(within(container).getByRole('button', { name: 'この長さを地図に反映' }))
    expect(within(container).getByLabelText('現在の設定概要')).toHaveTextContent('第1レグ1.50km')
    await waitFor(() => expect(issueButton).toBeEnabled())
    fireEvent.click(issueButton)
    expect(onIssueEvent).toHaveBeenCalledOnce()
    expect(onIssueEvent.mock.calls[0][0].targetLengthMetres).toBeCloseTo(
      totalLengthMetresFromFirstLeg(1_500, 'O2', '470', 8, 'separate', 0.15 * 1_852),
      6,
    )

    fireEvent.change(firstLegInput, { target: { value: '1.20' } })
    fireEvent.click(within(container).getByRole('button', { name: 'デフォルトに戻す' }))
    const recommendation = recommendedCourseLength('470', 8, 50, 'O2')
    expect(firstLegInput).toHaveValue(Number(recommendation.firstLegKilometres.toFixed(2)))
    expect(within(container).getByLabelText('現在の設定概要')).toHaveTextContent(`第1レグ${recommendation.firstLegKilometres.toFixed(2)}km`)
  })
})
