/**
 * The one "go back" control used by every screen: always the first thing in the top-left corner,
 * with a chevron so it reads as navigation rather than an action. `label` names where it goes.
 */
import type { ReactNode } from "react";

export function BackButton({ label = "Menu", onClick, testId, disabled, title, describe }: { label?: string; onClick(): void; testId?: string; disabled?: boolean; title?: string; /** Accessible name when the label is an action ("Leave lobby"), not a place. */ describe?: string }) {
  const name = describe ?? `Back to ${label.toLowerCase()}`;
  return (
    <button type="button" className="btn-back" onClick={onClick} disabled={disabled} aria-label={name} title={title ?? name} data-testid={testId}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span>{label}</span>
    </button>
  );
}

/** Screen header: back button, title, and the screen's own actions on the right. */
export function ScreenHeader({ back, title, sub, children, className }: { back: ReactNode; title: ReactNode; sub?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <header className={`screen-head${className ? ` ${className}` : ""}`}>
      {back}
      <div className="screen-title">
        <h2>{title}</h2>
        {sub && <div className="muted small">{sub}</div>}
      </div>
      {children && <div className="screen-actions">{children}</div>}
    </header>
  );
}
