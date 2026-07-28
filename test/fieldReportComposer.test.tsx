import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FieldReportComposer } from '../src/components/FieldReportComposer'

describe('FieldReportComposer', () => {
  it('makes a report a reviewable draft instead of sending it immediately', () => {
    const onSelect = vi.fn()
    render(<FieldReportComposer assignment="1マーク（自分）" onSelect={onSelect} />)

    expect(screen.getByText('選ぶと下書きに入ります・自動送信しません')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'マーク異常を下書きに追加' }))

    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect.mock.calls[0]?.[0]).toMatchObject({
      kind: 'mark-problem',
      priority: 'urgent',
    })
  })
})
