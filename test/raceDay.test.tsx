import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import App from '../src/App'
import { FirstFinishPanel } from '../src/components/FirstFinishPanel'
import { DEMO_RACES, INITIAL_WIND } from '../src/domain'
import { mergeObservations, raceWind } from '../src/markWind'
import { loadEventBootstrap } from '../src/eventClient'
import { saveEventSnapshot } from '../src/offlineStore'

vi.mock('../src/authClient', async (original) => ({
  ...await original<typeof import('../src/authClient')>(),
  loadSession: async () => ({ mode: 'authenticated', user: { id: 'user' } }),
}))
vi.mock('../src/eventClient', async (original) => ({
  ...await original<typeof import('../src/eventClient')>(),
  loadEventBootstrap: vi.fn(() => new Promise(() => {})),
}))
vi.mock('../src/offlineStore', async (original) => ({
  ...await original<typeof import('../src/offlineStore')>(),
  saveEventSnapshot: vi.fn(),
}))
vi.mock('../src/components/MapView', () => ({ MapView: () => null }))

describe('race day handoff', () => {
  it('never writes practice data or offers signals during a slow event load', async () => {
    history.replaceState(null, '', '/e/simulation')
    try {
      render(<App />)
      await waitFor(() => expect(loadEventBootstrap).toHaveBeenCalledWith('simulation'), { timeout: 15000 })
      await new Promise((resolve) => setTimeout(resolve, 350))
      expect(saveEventSnapshot).not.toHaveBeenCalled()
      expect(screen.getByRole('link', { name: 'Dit-Lab.' })).toHaveAttribute('href', 'https://dit-lab.jp/')
      const credits = screen.getAllByRole('link', { name: 'Created by Dit-Lab,(Daiki ITO)' })
      expect(credits.map(link => link.dataset.ditCredit)).toEqual(['header', 'footer'])
      for (const link of credits) expect(link).toHaveAttribute('href', 'https://dit-lab.jp/profile/')
      expect(screen.getByRole('button', { name: 'ダークモード' })).toBeInTheDocument()
      expect(screen.queryByLabelText('レース信号を選択')).toBeNull()
    } finally {
      history.replaceState(null, '', '/')
    }
  }, 30000)

  it('keeps unsent sail numbers and notes with the race id even with identical labels', () => {
    const panel = (id: string) => <FirstFinishPanel race={{ ...DEMO_RACES[0], status: 'racing', id }}
      canAdopt canRecord onRecord={vi.fn()} onAdopt={vi.fn()} />
    const view = render(panel('first'))
    const sail = () => screen.getByLabelText('セール番号（任意）')
    const note = () => screen.getByLabelText('メモ（任意）')
    fireEvent.change(sail(), { target: { value: 'JPN 512' } })
    fireEvent.change(note(), { target: { value: '再確認' } })
    view.rerender(panel('next'))
    expect(sail()).toHaveValue('')
    expect(note()).toHaveValue('')
    view.rerender(panel('first'))
    expect(sail()).toHaveValue('JPN 512')
    expect(note()).toHaveValue('再確認')
  })

  it('keeps 0° and separates mark, race and late observations in either arrival order', () => {
    const wind = { ...INITIAL_WIND, raceId: 'a', directionDegrees: 0, observedAt: '2026-10-20T00:01:00Z' }
    const readings = [
      wind,
      { ...wind, directionDegrees: 359, observedAt: '2026-10-20T00:00:00Z' },
      { ...wind, directionDegrees: 100, markId: '1', observedAt: '2026-10-20T00:03:00Z' },
      { ...wind, directionDegrees: 42, raceId: 'b' },
    ]
    for (const order of [readings, readings.toReversed()]) {
      const merged = mergeObservations(order)
      expect(merged).toHaveLength(3)
      expect(raceWind(merged, 'a')?.directionDegrees).toBe(0)
      expect(raceWind(merged, 'b')?.directionDegrees).toBe(42)
      expect(raceWind(merged, 'c')).toBeUndefined()
    }
  })
})
