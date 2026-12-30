import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StartSequence } from '../src/components/StartSequence'

afterEach(cleanup)

function setup() {
  const execute = vi.fn()
  const view = (revision: number) => <StartSequence eventSlug="practice" eventName="練習" raceNumber="2R" className="470"
    raceId="two" raceStatus="racing" courseRevision={revision} warningAt="2026-11-06T00:30:00Z" preparatoryFlag="P" serverOffsetMs={0}
    officialAudio={{ status: 'available', raceId: 'two', networkAvailable: true }} officialAudioDeviceId="test"
    canControlSignals canChangeCourse canForceAudioTakeover={false}
    marks={['1', '2'].map(id => ({ id, shortLabel: id, label: id + 'マーク', status: 'planned', target: [0, 0] }))}
    onClaimOfficialAudio={vi.fn()} onReleaseOfficialAudio={vi.fn()} onSignalExecuted={execute} onAudioExecuted={vi.fn()} />
  const ui = render(view(6))
  fireEvent.click(screen.getByLabelText('レース信号を選択'))
  fireEvent.click(screen.getByRole('button', { name: /次のレグを変更/ }))
  return { execute, revise: () => ui.rerender(view(7)) }
}

it('never presents invalid north as a valid bearing or allows a change onto its own origin', () => {
  const { execute } = setup()
  const dialog = within(screen.getByRole('dialog'))
  const angle = dialog.getByRole('spinbutton')
  const send = dialog.getByRole('button', { name: /実行して記録/ })
  fireEvent.change(angle, { target: { value: '360' } })
  expect(dialog.queryByText(/000°T/)).toBeNull()
  expect(angle).toHaveAttribute('aria-invalid', 'true')
  expect(send).toBeDisabled()
  fireEvent.change(angle, { target: { value: '0' } })
  const target = dialog.getByLabelText(/位置を変更する/)
  fireEvent.change(target, { target: { value: '1' } })
  expect(send).toBeDisabled()
  fireEvent.change(target, { target: { value: '2' } })
  expect(dialog.getByText(/000°T/)).toBeVisible()
  expect(dialog.getByText(/1マーク → 2マーク/)).toBeVisible()
  expect(dialog.getByText(/第6版/)).toBeVisible()
  fireEvent.click(send)
  expect(execute).toHaveBeenCalledWith(expect.objectContaining({ targetMarkId: '2', changeFromMarkId: '1', newBearing: 0 }))
})

it('dismisses a pending signal when the course revision changes', () => {
  const { execute, revise } = setup()
  revise()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(execute).not.toHaveBeenCalled()
})
