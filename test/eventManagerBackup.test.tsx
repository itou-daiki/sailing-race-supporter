import { AuthPanel } from '../src/components/AuthPanel'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventManager } from '../src/components/EventManager'
import { recommendedCourseLength } from '../src/course'

describe('EventManager free-only backup UI', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('separates event creation from management and uses device backups', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)))

    render(<EventManager
      session={{
        mode: 'authenticated',
        user: { id: 'owner-1', displayName: '大会管理者' },
        expiresAt: '2026-07-20T00:00:00.000Z',
        authenticatedAt: '2026-07-19T00:00:00.000Z',
      }}
      currentEventSlug="free-regatta"
      currentEventId="event-1"
      currentEventName="無料運用大会"
      isCurrentEventOwner
      resources={{ areas: [], boats: [], marks: [], members: [] }}
      races={[]}
      assignmentRealtimeAvailable={false}
      onUpdateAssignment={vi.fn()}
      onRequestAuthentication={vi.fn()}
      onEventStructureChanged={vi.fn()}
      onRecoverParticipation={vi.fn()}
      onClose={vi.fn()}
    />)

    expect(screen.getByRole('button', { name: /新しい大会を作る/u })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /大会を選ぶ/u })).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByText('課金のない端末保存')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /現在の大会を管理/u }))
    expect(screen.getByText('課金のない端末保存')).toBeInTheDocument()
    expect(screen.getByText(/D1には無料のTime Travelが常時有効/u)).toBeInTheDocument()
    expect(screen.queryByText('R2暗号化バックアップ')).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'タイムキーパー' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '記録員' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /新しい大会を作る/u }))
    expect(screen.getByText('大会情報と運営体制')).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '初期コース' })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /通常運営（複数メンバー）/u })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('radio', { name: /ワンオペ（1人で兼務）/u }))
    expect(screen.getByText('ワンオペ用に初期設定します')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: '大会名' }), { target: { value: '2026 別府湾サマーレガッタ' } })
    fireEvent.click(screen.getByRole('button', { name: '次へ：レース設定' }))

    expect(screen.getByRole('combobox', { name: '初期コース' })).toHaveValue('O2')
    expect(screen.getByRole('radio', { name: /O2.*トラペゾイド・アウターループ/u })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('トラペゾイド（O2）— アウター・風上レグ2回')).toBeInTheDocument()
    expect(screen.getByLabelText('標準回航順序：Start、1、2、3S/3P、2、3P、Finish')).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: '大会の1マークまでの距離（m）' })).toHaveValue(
      Math.round(recommendedCourseLength('470', 8).firstLegKilometres * 1_000),
    )
    fireEvent.change(screen.getByRole('spinbutton', { name: '初期風速（kt）' }), { target: { value: '4' } })
    expect(screen.getByRole('spinbutton', { name: '大会の1マークまでの距離（m）' })).toHaveValue(
      Math.round(recommendedCourseLength('470', 4).firstLegKilometres * 1_000),
    )

    fireEvent.click(screen.getByRole('button', { name: '次へ：海面と確認' }))
    expect(screen.getByText('本部船の初期位置を決めて確認')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'レースエリアを変える' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('通常操作は地図の移動・拡大縮小のみ')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'レースエリアを変える' }))
    expect(screen.getByRole('button', { name: '位置を確定' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('青いピンを押したままドラッグ')).toBeInTheDocument()
    expect(screen.getByText('緯度・経度を直接入力する')).toBeInTheDocument()
    expect(screen.getByLabelText('レース海面の経度')).toHaveValue(131.5221959)
    expect(screen.getByLabelText('レース海面の緯度')).toHaveValue(33.2786648)
    expect(screen.getByText('2026 別府湾サマーレガッタ')).toBeInTheDocument()
    expect(screen.getByText('3レース・470')).toBeInTheDocument()
    expect(screen.getByText('ワンオペ（1人で兼務）')).toBeInTheDocument()
    expect(screen.getByText(/ワンオペ運営艇1隻と兼務用タスク/u)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /この内容で大会URLを発行/u })).toBeEnabled()
  })

  it('guides returning participants to sign in without asking them to register as organizers', () => {
    const onRequestAuthentication = vi.fn()
    render(<EventManager
      session={{ mode: 'anonymous' }}
      currentEventSlug="demo"
      currentEventName="デモ大会"
      isCurrentEventOwner={false}
      resources={{ areas: [], boats: [], marks: [], members: [] }}
      races={[]}
      assignmentRealtimeAvailable={false}
      onUpdateAssignment={vi.fn()}
      onRequestAuthentication={onRequestAuthentication}
      onEventStructureChanged={vi.fn()}
      onRecoverParticipation={vi.fn()}
      onClose={vi.fn()}
    />)

    expect(screen.getByText(/登録済みパスキーでログイン/u)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '本人確認へ進む' }))
    expect(onRequestAuthentication).toHaveBeenCalledOnce()
  })

  it('prioritizes the intended action and never pre-fills another organizer’s name', () => {
    const props = { session: { mode: 'anonymous' } as const, onSessionChange: vi.fn(), onClose: vi.fn() }
    const panel = render(<AuthPanel {...props} preferLogin />)
    const firstAction = () => panel.container.querySelector('.auth-panel__body button')
    expect(firstAction()).toHaveTextContent('登録済みパスキーでログイン')
    expect(screen.getByLabelText('大会管理者名')).toHaveValue('')
    panel.rerender(<AuthPanel {...props} preferLogin={false} />)
    expect(firstAction()).toHaveTextContent('新しい管理者パスキーを登録')
    expect(firstAction()).toBeDisabled()
  })
})
