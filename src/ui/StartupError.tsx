/**
 * Shown when the app could not start (2026-12-18): what failed, at which stage, and ways out — try
 * again, start without custom content packs (safe mode, for one start), copy the details.
 */
import { useState } from "react";
import { requestSafeStart, type StartupStage } from "./splash.js";

export function StartupError({ message, stage, detail }: { message: string; stage: StartupStage; detail: string }) {
  const [copied, setCopied] = useState(false);
  const contentStage = stage === "Reading content packs" || stage === "Validating content";
  return (
    <div className="app startup-error" role="alert" data-testid="startup-error">
      <div className="startup-error-card">
        <h1>Modular Chess could not start</h1>
        <p>
          Something went wrong while <b>{stage.toLowerCase()}</b>: {message}
        </p>
        {contentStage && <p className="muted small">A custom content pack may be causing this. Starting without custom packs lets you open the editor or Content Packs to fix or disable it.</p>}
        <div className="startup-error-actions">
          <button className="btn-primary" onClick={() => globalThis.location.reload()} data-testid="startup-retry">Try again</button>
          <button className="btn-secondary" onClick={() => { requestSafeStart(); globalThis.location.reload(); }} data-testid="startup-safe">Start without custom packs</button>
          <button className="btn-secondary" onClick={() => void navigator.clipboard?.writeText(`${stage}: ${message}\n\n${detail}`).then(() => setCopied(true))}>{copied ? "Copied" : "Copy details"}</button>
        </div>
        <details>
          <summary className="muted small">Details</summary>
          <pre className="small">{detail}</pre>
        </details>
      </div>
    </div>
  );
}
