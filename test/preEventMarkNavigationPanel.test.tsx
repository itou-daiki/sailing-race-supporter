import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PreEventMarkNavigationPanel } from '../src/components/PreEventMarkNavigationPanel'

afterEach(cleanup)

const plannedMark = {
  id: 'mark-1',
  label: '1マーク',
  shortLabel: '1',
  target: [131.5235797, 33.2963593] as const,
  status: 'planned' as const,
}

describe('PreEventMarkNavigationPanel', () => {
  it('measures from the displayed RC to the displayed mark, including actual overrides and coincident points', () => {
    const rc = { ...plannedMark, id: 'rc', shortLabel: 'RC', actual: [135, 0] as const }
    const content = (lon: number) => (
      <PreEventMarkNavigationPanel
        mark={{ ...plannedMark, actual: [lon, 0] }}
        committeeBoat={rc}
        navigationActive={false}
        hasCurrentPosition={false}
        onClose={vi.fn()}
        onToggleNavigation={vi.fn()}
        onRecordMark={vi.fn()}
        onClearRecordedMark={vi.fn()}
      />
    )
    const { rerender } = render(content(135.01))
    const check = screen.getByLabelText('本部船からの照合')
    expect(check).toHaveTextContent('本部船 RC（記録）')
    expect(check).toHaveTextContent('N0°00.0000′ E135°00.0000′')
    expect(check).toHaveTextContent('090°T')
    expect(check).toHaveTextContent('1,112 m')
    rerender(content(134.99))
    expect(check).toHaveTextContent('270°T')
    rerender(content(135))
    expect(check).toHaveTextContent('0 m')
    expect(check).not.toHaveTextContent('°T')
  })

  it('keeps navigation information outside the map with a clear remaining distance', () => {
    const onToggleNavigation = vi.fn()
    render(
      <PreEventMarkNavigationPanel
        mark={plannedMark}
        navigationActive
        navigationDistanceMetres={128.4}
        currentPositionAccuracy={6.2}
        hasCurrentPosition
        onClose={vi.fn()}
        onToggleNavigation={onToggleNavigation}
        onRecordMark={vi.fn()}
        onClearRecordedMark={vi.fn()}
      />,
    )

    expect(screen.getByRole('region', { name: '1の座標と案内' })).toHaveClass('is-navigating')
    expect(screen.getByText('あと 128 m')).toBeInTheDocument()
    expect(screen.getByText('GPS ±6m')).toBeInTheDocument()
    expect(screen.getByText('N33°17.7816′ E131°31.4148′')).toBeInTheDocument()
    expect(screen.getByText('N33°17′46.89″ E131°31′24.89″')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '案内を終了' }))
    expect(onToggleNavigation).toHaveBeenCalledOnce()
  })

  it('explains why remaining distance is unavailable without covering the map', () => {
    render(
      <PreEventMarkNavigationPanel
        mark={plannedMark}
        navigationActive
        hasCurrentPosition={false}
        onClose={vi.fn()}
        onToggleNavigation={vi.fn()}
        onRecordMark={vi.fn()}
        onClearRecordedMark={vi.fn()}
      />,
    )

    expect(screen.getByText('現在地を取得中')).toBeInTheDocument()
    expect(screen.getByText('位置情報を許可すると、現在地からの残り距離を表示します。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '現在地で打つ' })).toBeDisabled()
  })
})
