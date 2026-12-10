/**
 * Contains a rendering failure to the part of the interface that failed: the rest of the screen
 * keeps working and nothing held outside it (unsaved editor documents, the game) is lost.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { log } from "../core/log.js";

interface Props {
  /** What failed, for the message (e.g. "This field", "The editor"). */
  label: string;
  children: ReactNode;
  /** Extra actions offered next to "Try again" (e.g. switch to JSON). */
  actions?: ReactNode;
  /** Changing this resets the boundary (e.g. the document or value shown). */
  resetKey?: unknown;
  compact?: boolean;
}

export class ErrorBoundary extends Component<Props, { error: Error | null; key: unknown }> {
  override state = { error: null as Error | null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(p: Props, s: { error: Error | null; key: unknown }) {
    return p.resetKey !== s.key ? { error: null, key: p.resetKey } : null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    log("ui", "error", `${this.props.label} could not be displayed: ${error.message} ${(info.componentStack ?? "").split("\n").slice(0, 4).join(" ")}`);
  }

  override render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    return (
      <div className={`ui-error${this.props.compact ? " compact" : ""}`} role="alert" data-testid="ui-error">
        <b>{this.props.label} could not be displayed.</b> <span className="muted small">{e.message}</span>
        <div className="ui-error-actions">
          <button className="btn-ghost btn-sm" onClick={() => this.setState({ error: null })}>Try again</button>
          {this.props.actions}
        </div>
        {!this.props.compact && <div className="muted small">Nothing was lost: unsaved changes are kept. Details are in the debug log.</div>}
      </div>
    );
  }
}
