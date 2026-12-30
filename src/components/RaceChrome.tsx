import type { ReactNode } from 'react'

function Credit({ position }: { position: 'header' | 'footer' }) {
  return (
    <a data-dit-credit={position} href="https://dit-lab.jp/profile/" target="_blank" rel="noopener noreferrer">
      Created by Dit-Lab,(Daiki ITO)
    </a>
  )
}

export function RaceHeader({ className = '', children }: { className?: string, children?: ReactNode }) {
  return (
    <header className={`site-header ${className}`}>
      <div className="site-brand">
        <a data-dit-logo="" href="https://dit-lab.jp/" target="_blank" rel="noopener noreferrer">
          <img src="/dit-lab.svg" alt="Dit-Lab." />
        </a>
        <div>
          <strong>Sailing Race Supporter</strong>
          <Credit position="header" />
        </div>
      </div>
      {children}
      <button type="button" data-dit-theme-toggle="" aria-label="ダークモード" aria-pressed="false" />
    </header>
  )
}

export function RaceFooter({ children }: { children?: ReactNode }) {
  return (
    <footer className="site-footer">
      <Credit position="footer" />
      {children}
    </footer>
  )
}
