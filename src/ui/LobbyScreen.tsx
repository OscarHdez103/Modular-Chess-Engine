/**
 * Private lobby (spec §28): one lobby code for everyone; players with profiles, readiness and
 * connection; a shared pastime in the middle (Territory); the next game's setup (same building
 * blocks as local games), seats with claiming, locking, shuffling and bot autofill; chat;
 * automatic reconnection and host changes. Host controls appear only for the host.
 */
import { BackButton } from "./BackButton.js";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ContentRegistry } from "../content/registry.js";
import type { JsonValue } from "../core/json.js";
import type { Runtime } from "../runtime/bootstrap.js";
import type { LobbyPeer } from "../networking/lobby.js";
import type { LobbyHost } from "../networking/host.js";
import { ACTIVITY, ACTIVITY_KINDS, knightTargets, territoryPaint, territoryTargets, type ActivityKind, type ActivityView } from "../networking/activity.js";
import type { AutofillConfig, LobbyView, ParticipantView, ProfileCard, SeatView } from "../networking/protocol.js";
import { answerInvitation, createInvitation, parseIceServers, readInvitation, webrtcAvailable, type Invitation } from "../networking/webrtc.js";
import { parseJoinInput, type JoinTarget } from "../networking/codes.js";
import type { BoardTheme } from "./Board.js";
import { effectiveGamemode } from "../content/gamemode-extensions.js";
import { BoardPicker, GamemodePicker, GameOptionsEditor, MiniBoard, RulesEditor, TimeControlPicker, type Param } from "./setup.js";
import type { Settings } from "./settings.js";
import { ProfileAvatar } from "./ProfileScreen.js";

/** Re-renders on any lobby change (either role, including role changes). */
function useLobby(peer: LobbyPeer): { lobby: LobbyView | null; me: string | null } {
  const [, force] = useState(0);
  useEffect(() => {
    const bump = () => force((x) => x + 1);
    const offPeer = peer.subscribe(bump);
    const g = peer.guest;
    const offs = g ? [g.on("content", bump), g.on("lobby", bump)] : [];
    const tick = setInterval(bump, 1000); // timers of the activity
    return () => {
      offPeer();
      offs.forEach((o) => o());
      clearInterval(tick);
    };
  }, [peer, peer.guest, peer.host]);
  if (peer.host) return { lobby: peer.host.view(), me: peer.host.me };
  return { lobby: peer.guest?.lobby ?? null, me: peer.guest?.you ?? null };
}

export interface LobbyScreenProps {
  peer: LobbyPeer;
  runtime: Runtime;
  registry: ContentRegistry;
  settings: Settings;
  theme: BoardTheme;
  onLeave(): void;
  onOpenGame(): void;
  gameRunning: boolean;
  onEditProfile(): void;
  /** Remembers the host's game options for next time. */
  onOptionsUsed?(o: LobbyView["settings"]["options"]): void;
}

export function LobbyScreen({ peer, runtime, registry, settings, theme, onLeave, onOpenGame, gameRunning, onEditProfile, onOptionsUsed }: LobbyScreenProps) {
  const { lobby, me } = useLobby(peer);
  const [error, setError] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const host = peer.host;
  const act = (f: () => unknown) => {
    try {
      setError(null);
      const r = f();
      if (r instanceof Promise) r.catch((e) => setError((e as Error).message));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (peer.status === "ended") {
    return (
      <div className="lobby" data-testid="lobby">
        <div className="lb-card lb-ended" data-testid="lobby-ended">
          <h2>The lobby ended</h2>
          <p>{peer.endReason}</p>
          <p className="muted small">Games you played are in Saved games &amp; replays (finished ones also count in your profile).</p>
          <button className="btn-primary" onClick={onLeave}>Back to the menu</button>
        </div>
      </div>
    );
  }
  if (!lobby) {
    return (
      <div className="lobby" data-testid="lobby">
        <header className="lb-head"><BackButton onClick={onLeave} describe="Cancel and go back to the menu" testId="lobby-leave" /></header>
        <div className="lb-card">{peer.status === "pending" ? "Waiting for the host to let you in…" : "Connecting to the lobby…"}</div>
      </div>
    );
  }
  const mine = lobby.participants.find((p) => p.id === me);
  const isHost = !!host;
  const st = lobby.settings;
  const snapshot = host ? null : (peer.guest?.content.get(String(st.contentHash)) ?? null);
  return (
    <div className="lobby" data-testid="lobby">
      <header className="lb-head">
        <BackButton label={isHost ? "Close lobby" : "Leave lobby"} describe={isHost ? "Close the lobby and go back to the menu" : "Leave the lobby and go back to the menu"} onClick={onLeave} testId="lobby-leave" />
        <div className="lb-title">
          <h2>{lobby.name}</h2>
          <div className="muted small">{isHost ? "You are the host · only you need the content packs" : `Hosted by ${lobby.participants.find((p) => p.host)?.profile.name ?? "?"}`}{lobby.epoch > 1 ? " · the host changed during this lobby" : ""}</div>
        </div>
        <CodeChip peer={peer} lobby={lobby} onError={setError} />
        <div className="row">
          {gameRunning && <button className="btn-primary" onClick={onOpenGame} data-testid="lobby-open-game">▶ Back to the game</button>}
        </div>
      </header>
      {peer.status === "reconnecting" && <div className="notice warn" data-testid="lobby-reconnecting">Connection lost — reconnecting automatically…</div>}
      {peer.status === "taking-over" && <div className="notice warn">The host left — taking over as host…</div>}
      {peer.listenError && isHost && <div className="notice warn small">Friends cannot find this lobby by code here ({peer.listenError}). Invite them with the manual codes below, or set a signalling relay in Settings → Friends.</div>}
      {host?.awaitingKey && <div className="notice warn small">The interrupted game continues as soon as {lobby.participants.find((p) => p.id === host.awaitingKey!.holder)?.profile.name ?? "its key holder"} is back.</div>}
      {error && <div className="error small" role="alert">{error}</div>}
      {host && lobby.participants.filter((p) => p.pending).map((p) => (
        <div key={p.id} className="notice lb-knock" data-testid={`knock-${p.profile.name}`}>
          <ProfileAvatar avatar={p.profile.avatar} color={p.profile.color} size={26} /> <b>{p.profile.name}</b> wants to join.
          <button className="btn-primary btn-sm" onClick={() => host.admit(p.id)} data-testid="knock-admit">Let in</button>
          <button className="btn-ghost btn-sm" onClick={() => host.reject(p.id)}>Decline</button>
        </div>
      ))}
      <div className="lb-grid">
        <div className="lb-col">
          <section className="lb-card lb-players">
            <h3>Players <span className="count">{lobby.participants.length}</span></h3>
            <ul>
              {lobby.participants.map((p) => (
                <PlayerRow key={p.id} p={p} me={p.id === me} host={host} deputy={lobby.succession[0] === p.id} onError={setError} onHandOver={() => act(() => peer.handOver(p.id))} />
              ))}
            </ul>
            <div className="row">
              <button className="btn-ghost btn-sm" onClick={onEditProfile} data-testid="lobby-profile">✎ My profile</button>
              {!isHost && mine && !mine.seats.length && <span className="muted small">You are watching. Take a free seat to play.</span>}
            </div>
            {host && <HostAccess host={host} />}
            {host && <ManualInvite host={host} settings={settings} />}
          </section>
          <Chat peer={peer} lobby={lobby} me={me} />
        </div>
        <Activity view={lobby.activity} me={me} isHost={isHost} onPlay={(op) => (host ? host.play(op) : peer.guest?.play(op))} />
        <section className="lb-card lb-game" data-testid="lobby-game">
          <h3>Next game</h3>
          <GameSummary lobby={lobby} runtime={runtime} theme={theme} snapshot={snapshot} registry={host ? registry : null} />
          {host && <button className="btn-secondary" onClick={() => setSetupOpen(true)} data-testid="lobby-setup" disabled={lobby.phase === "game"}>⚙ Set up the game</button>}
          <SeatsPanel peer={peer} lobby={lobby} me={me} onError={setError} />
          <StartPanel peer={peer} lobby={lobby} me={me} onError={setError} onStarted={() => onOptionsUsed?.(st.options)} />
          {lobby.results.length > 0 && (
            <div className="lb-results">
              <h4>Results</h4>
              <ol>{lobby.results.slice(-5).map((r) => <li key={r.gameId}>{r.gamemodeName}: {r.summary}</li>)}</ol>
            </div>
          )}
        </section>
      </div>
      {setupOpen && host && (
        <div className="modal" role="dialog" aria-label="Game setup" onPointerDown={(e) => e.target === e.currentTarget && setSetupOpen(false)}>
          <HostSetup host={host} runtime={runtime} registry={registry} theme={theme} onClose={() => setSetupOpen(false)} onError={setError} />
        </div>
      )}
    </div>
  );
}

// ───────────────────────────── code, access, invitations ─────────────────────────────

function CodeChip({ peer, lobby, onError }: { peer: LobbyPeer; lobby: LobbyView; onError(e: string): void }) {
  const [open, setOpen] = useState(false);
  const code = lobby.code ?? peer.target.code;
  const copy = (t: string) => void navigator.clipboard?.writeText(t).catch(() => onError("Copy failed; select the code instead"));
  return (
    <div className="lb-code" data-testid="lobby-code-box">
      <span className="muted tiny">Lobby code</span>
      <button className="code" onClick={() => copy(code)} title="Copy" data-testid="lobby-code">{code}</button>
      <button className="btn-ghost btn-sm" onClick={() => setOpen(!open)} aria-expanded={open} title="More ways to join">⋯</button>
      {open && (
        <div className="lb-routes" data-testid="lobby-routes">
          {(lobby.share ?? []).length === 0 && <div className="muted small">Friends type the code in “Join a lobby”. If they are not on your network, see Settings → Friends.</div>}
          {(lobby.share ?? []).map((s) => (
            <div key={s} className="route">
              <code>{s}</code>
              <button className="btn-ghost btn-sm" onClick={() => copy(s)}>Copy</button>
              <span className="muted tiny">{s.startsWith("mchess://") ? "through your relay" : s.includes("@") ? "direct: VPN, or a forwarded port" : "same network"}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function HostAccess({ host }: { host: LobbyHost }) {
  return (
    <div className="lb-access" data-testid="lobby-access">
      <button className={`toggle${host.locked ? " on" : ""}`} onClick={() => host.setLocked(!host.locked)} title={host.locked ? "Locked: nobody gets in by themselves (with “Ask me”, they knock and you decide). Reconnections always work." : "Open: anyone with the code joins (unless “Ask me” is on)"} data-testid="lobby-lock">{host.locked ? "🔒 Locked" : "🔓 Open"}</button>
      <button className={`toggle${host.approval ? " on" : ""}`} onClick={() => host.setApproval(!host.approval)} title={host.approval ? "New players knock; you let them in" : host.locked ? "Off: nobody new can join while locked" : "Off: anyone with the code joins"} data-testid="lobby-approval">✋ Ask me</button>
      <button className="toggle" onClick={() => host.regenerateCode()} title="Make a new code; the old one stops working at once" data-testid="lobby-new-code">↻ New code</button>
    </div>
  );
}

/** Fallback: one-to-one invitation and reply codes (WebRTC), when the lobby code cannot be found. */
function ManualInvite({ host, settings }: { host: LobbyHost; settings: Settings }) {
  const [inv, setInv] = useState<Invitation | null>(null);
  const [reply, setReply] = useState("");
  const [status, setStatus] = useState("");
  if (!webrtcAvailable()) return null;
  return (
    <details className="lb-invite">
      <summary className="small">Invite with a code pair (if the lobby code does not work)</summary>
      {!inv ? (
        <button className="btn-secondary btn-sm" data-testid="invite-create" onClick={() => void createInvitation({ secret: host.code, lobby: host.view().name, host: host.participants.get(host.me)?.profile.name ?? "Host" }, parseIceServers(settings.iceServers)).then(setInv).catch((e) => setStatus((e as Error).message))}>
          Create an invitation
        </button>
      ) : (
        <div className="lb-codes">
          <label>1. Send this invitation to one friend<textarea readOnly rows={3} value={inv.code} data-testid="invite-code" onFocus={(e) => e.target.select()} /></label>
          <label>2. Paste their reply<textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} data-testid="invite-reply" /></label>
          <button className="btn-primary btn-sm" data-testid="invite-connect" disabled={!reply.trim()} onClick={() => {
            setStatus("Connecting…");
            inv.accept(reply).then((t) => { host.accept(t); setInv(null); setReply(""); setStatus("Connected."); }).catch((e) => setStatus((e as Error).message));
          }}>Connect</button>
        </div>
      )}
      {status && <div className="muted small" data-testid="invite-status">{status}</div>}
    </details>
  );
}

// ───────────────────────────── players and chat ─────────────────────────────

function PlayerRow({ p, me, host, deputy, onError, onHandOver }: { p: ParticipantView; me: boolean; host: LobbyHost | null; deputy: boolean; onError(e: string): void; onHandOver(): void }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<"kick" | "ban" | null>(null);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) { setOpen(false); setConfirm(null); } };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); setConfirm(null); } };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  const s = p.profile.stats;
  const manage = !!host && !me && !p.pending;
  const remove = (ban: boolean) => {
    try { host?.kick(p.id, ban); } catch (e) { onError((e as Error).message); }
    setOpen(false);
    setConfirm(null);
  };
  return (
    <li ref={ref} className={`lb-player${p.connected ? "" : " offline"}${p.pending ? " pending" : ""}`} data-testid={`player-${p.profile.name}`}>
      <button className="lb-who" onClick={() => setOpen(!open)} title="Profile">
        <ProfileAvatar avatar={p.profile.avatar} color={p.profile.color} size={36} />
      </button>
      <div>
        <div className="name">
          {p.profile.name}
          {me && <span className="chip">you</span>}
          {p.host && <span className="chip host">host</span>}
          {deputy && <span className="chip" title="Takes over if the host leaves">next host</span>}
        </div>
        <div className="muted small">{p.pending ? "wants to join" : !p.connected ? "offline" : p.seats.length ? `plays ${p.seats.join(", ")}` : "watching"}{p.latencyMs !== undefined && p.connected ? ` · ${p.latencyMs} ms` : ""}</div>
      </div>
      <div className="state">
        {p.content === "syncing" && !p.pending && <span className="chip warn" title="Receiving the game's content">⟳</span>}
        {!p.host && !p.pending && <span className={`chip ${p.ready ? "ok" : "muted"}`}>{p.ready ? "✓ ready" : "not ready"}</span>}
        <i className={`dot ${p.connected ? "on" : "off"}`} title={p.connected ? "Connected" : "Disconnected"} />
        {host && !me && p.pending && (
          <>
            <button className="btn-primary btn-sm" onClick={() => host.admit(p.id)} data-testid={`admit-${p.profile.name}`}>Let in</button>
            <button className="btn-ghost btn-sm" onClick={() => host.reject(p.id)}>✕</button>
          </>
        )}
        {!p.pending && (
          <button className={`lb-more${open ? " on" : ""}`} onClick={() => { setOpen(!open); setConfirm(null); }} aria-haspopup="menu" aria-expanded={open} aria-label={`Options for ${p.profile.name}`} title={manage ? "Profile and host actions" : "Profile"} data-testid={`more-${p.profile.name}`}>⋯</button>
        )}
      </div>
      {open && (
        <div className="lb-profile-pop" data-testid={`profile-pop-${p.profile.name}`}>
          <ProfileAvatar avatar={p.profile.avatar} color={p.profile.color} size={64} />
          <div className="lb-pop-body">
            <b>{p.profile.name}</b>
            {p.profile.motto && <div className="small">“{p.profile.motto}”</div>}
            <div className="muted small">{s ? `${s.games} games · ${s.wins} W · ${s.draws} D · ${s.losses} L` : "No statistics shared"}</div>
            {manage && !confirm && (
              <div className="lb-actions" role="menu">
                {p.connected && p.canHost !== false && <button role="menuitem" className="btn-secondary btn-sm" onClick={() => { setOpen(false); onHandOver(); }} data-testid={`make-host-${p.profile.name}`}>👑 Make host</button>}
                {p.connected
                  ? <button role="menuitem" className="btn-secondary btn-sm" onClick={() => setConfirm("kick")} data-testid={`kick-${p.profile.name}`} title="Removes them; they can join again with the code">Kick</button>
                  : <button role="menuitem" className="btn-secondary btn-sm" onClick={() => remove(false)} data-testid={`kick-${p.profile.name}`} title="Removes this offline player and frees their seat">Remove from lobby</button>}
                <button role="menuitem" className="btn-danger btn-sm" onClick={() => setConfirm("ban")} data-testid={`ban-${p.profile.name}`} title="Removes them and stops them joining this lobby again">Ban</button>
              </div>
            )}
            {manage && confirm && (
              <div className="lb-actions">
                <span className="small">{confirm === "kick" ? `Kick ${p.profile.name}? They can rejoin with the code.` : `Ban ${p.profile.name}? They can't rejoin this lobby.`}</span>
                <button className="btn-danger btn-sm" onClick={() => remove(confirm === "ban")} data-testid="confirm-remove">{confirm === "kick" ? "Kick" : "Ban"}</button>
                <button className="btn-ghost btn-sm" onClick={() => setConfirm(null)}>Cancel</button>
              </div>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** Guests clear the chat on their own device only (kept per lobby connection, shared by the lobby and the game). */
const guestClears = new WeakMap<LobbyPeer, number>();

/** Chat lines this device shows, and a function that clears them (for everyone when hosting). */
export function useChatLines(peer: LobbyPeer, chat: LobbyView["chat"]): { lines: LobbyView["chat"]; clear(): void; title: string } {
  const [, force] = useState(0);
  const clearedAt = guestClears.get(peer) ?? 0;
  const lines = chat.filter((l) => l.at > clearedAt);
  return {
    lines,
    title: peer.host ? "Clear the chat for everyone" : "Clear the chat on this device",
    clear: () => {
      if (peer.host) peer.host.clearChat();
      else {
        guestClears.set(peer, lines.at(-1)?.at ?? clearedAt);
        force((x) => x + 1);
      }
    },
  };
}

function Chat({ peer, lobby, me }: { peer: LobbyPeer; lobby: LobbyView; me: string | null }) {
  const [text, setText] = useState("");
  const { lines, clear, title } = useChatLines(peer, lobby.chat);
  const say = () => {
    if (!text.trim()) return;
    if (peer.host) peer.host.say(text);
    else peer.guest?.chat(text);
    setText("");
  };
  return (
    <section className="lb-card lb-chat">
      <h3>
        Chat
        <button className="btn-ghost btn-sm lb-chat-clear" onClick={clear} title={title} data-testid="chat-clear" disabled={!lines.length}>🧹 Clear</button>
      </h3>
      <div className="lb-chat-log" data-testid="lobby-chat">
        {lines.length === 0 && <div className="muted small">Messages appear here.</div>}
        {lines.map((l, i) => (l.system ? <div key={i} className="sys">{l.text}</div> : <div key={i} className={`line${l.from === me ? " mine" : ""}`}><b>{l.name}</b> {l.text}</div>))}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); say(); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Say something…" maxLength={500} aria-label="Chat message" data-testid="lobby-chat-input" />
        <button className="btn-secondary btn-sm" type="submit">Send</button>
      </form>
    </section>
  );
}

// ───────────────────────────── the shared pastimes ─────────────────────────────

type PlayOp = { op: "join" } | { op: "leave" } | { op: "paint"; cell: number; seq?: number } | { op: "switch"; kind: ActivityKind };

/** Lobby pastimes: switchable, with this device's own moves shown at once (the host confirms). */
function Activity({ view, me, isHost, onPlay }: { view: ActivityView; me: string | null; isHost: boolean; onPlay(op: PlayOp): void }) {
  const [pending, setPending] = useState<{ cell: number; at: number; kind: ActivityKind; round: number; seq: number }[]>([]);
  const [, tick] = useState(0);
  const lastClick = useRef(0);
  /** Move numbers; start from the clock so a remount never reuses numbers the host already answered. */
  const seq = useRef(Date.now());
  useEffect(() => {
    if (view.phase !== "playing" && view.phase !== "break") return;
    const id = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(id);
  }, [view.phase]);
  const idx = view.players.findIndex((p) => p.id === me);
  // Join/Leave answer at once; the host's confirmation follows.
  const [wanted, setWanted] = useState<boolean | null>(null);
  if (wanted !== null && wanted === idx >= 0) queueMicrotask(() => setWanted(null));
  useEffect(() => {
    if (wanted === null) return;
    const t = setTimeout(() => setWanted(null), 3000); // refused (e.g. full): show the truth again
    return () => clearTimeout(t);
  }, [wanted]);
  const playing = wanted ?? idx >= 0;
  const now = Date.now();
  // Drop, in order, the predictions the host has answered (applied or refused); a lost message expires.
  const ack = (me ? view.acks?.[me] : undefined) ?? -1;
  const live = pending.filter((p) => p.kind === view.kind && p.round === view.round && p.seq > ack && now - p.at < 4000);
  if (live.length !== pending.length) queueMicrotask(() => setPending(live));
  const remaining = Math.max(0, view.remainingMs - (view.at ? now - view.at : 0));
  const secs = Math.ceil(remaining / 1000);
  const act = (cell: number) => {
    const t = Date.now();
    if (t - lastClick.current < ACTIVITY.cooldownMs) return;
    lastClick.current = t;
    const n = ++seq.current;
    setPending((p) => [...p, { cell, at: t, kind: view.kind, round: view.round, seq: n }]);
    onPlay({ op: "paint", cell, seq: n });
  };
  const sorted = [...view.players].sort((a, b) => b.score - a.score);
  const canSwitch = isHost || view.phase !== "playing";
  return (
    <section className="lb-card lb-activity" data-testid="lobby-activity">
      <div className="lb-act-head">
        <div className="lb-act-tabs" role="tablist" aria-label="Pastime">
          {ACTIVITY_KINDS.map((k) => (
            <button key={k.kind} role="tab" aria-selected={view.kind === k.kind} disabled={!canSwitch && view.kind !== k.kind} title={canSwitch ? `Switch to ${k.name}` : "Switch between rounds"} onClick={() => view.kind !== k.kind && onPlay({ op: "switch", kind: k.kind })} data-testid={`activity-${k.kind}`}>
              {k.icon} {k.name}
            </button>
          ))}
        </div>
        <span className="muted small" data-testid="activity-timer">{view.phase === "playing" ? `Round ${view.round} · ${secs}s` : view.phase === "break" ? `Next round in ${secs}s` : view.phase === "paused" ? "Paused during the game" : "Join in — anyone, any time"}</span>
        <button className={playing ? "btn-ghost btn-sm" : "btn-primary btn-sm"} onClick={() => {
          setWanted(!playing);
          setPending([]);
          onPlay({ op: playing ? "leave" : "join" });
        }} data-testid="activity-toggle">{playing ? "Leave" : "Join"}</button>
      </div>
      <div className="lb-act-body">
        <div className="act-stage">{view.kind === "territory" ? <TerritoryBoard view={view} idx={idx} pending={live} onCell={act} /> : <KnightsBoard view={view} me={me} pending={live} onCell={act} />}</div>
        <div className="terr-side">
          <ol className="terr-scores">
            {sorted.map((p) => <li key={p.id} className={p.id === me ? "me" : ""}><i className="dot" style={{ background: p.color }} /> {p.name} <b>{p.score}</b></li>)}
          </ol>
          {view.lastWinners.length > 0 && <div className="small">🏆 Last round: {view.lastWinners.join(" & ")}</div>}
          <p className="muted tiny">
            {view.kind === "territory" ? `Paint cells next to your colour (others' too). ★ paints a 3×3 burst. Biggest territory after ${ACTIVITY.roundMs / 1000}s wins.` : `Jump like a knight onto coins. Landing on another knight sends it away and steals a coin. Most coins after ${ACTIVITY.roundMs / 1000}s wins.`}
          </p>
        </div>
      </div>
    </section>
  );
}

function TerritoryBoard({ view, idx, pending, onCell }: { view: ActivityView; idx: number; pending: { cell: number }[]; onCell(c: number): void }) {
  const n = ACTIVITY.size;
  const my = idx >= 0 ? String.fromCharCode(97 + idx) : "";
  // The board with this device's unconfirmed moves applied.
  const shown = useMemo(() => {
    const g = [...(view.grid ?? "")];
    let stars = [...view.stars];
    for (const p of pending) {
      const r = territoryPaint(p.cell, stars, n);
      for (const k of r.cells) g[k] = my;
      stars = stars.filter((x) => !r.starsHit.includes(x));
    }
    return { grid: g.join(""), stars };
  }, [view.grid, view.stars, pending, my, n]);
  const reachable = useMemo(() => (idx >= 0 && view.phase === "playing" ? territoryTargets(shown.grid, my, n) : new Set<number>()), [shown.grid, idx, my, view.phase, n]);
  return (
    <div className={`terr-grid${view.phase === "paused" ? " paused" : ""}`} style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }} data-testid="activity-grid">
      {[...shown.grid].map((c, k) => {
        const owner = c === "." ? null : view.players[c.charCodeAt(0) - 97];
        const star = shown.stars.includes(k);
        const can = reachable.has(k);
        return (
          <button key={k} className={`terr-cell${owner ? " owned" : ""}${can ? " can" : ""}${view.last?.includes(k) ? " last" : ""}`} style={owner ? { background: owner.color } : undefined} disabled={!can} onPointerDown={() => can && onCell(k)} aria-label={`Cell ${k}${owner ? ` (${owner.name})` : ""}${star ? " star" : ""}`}>
            {star ? "★" : ""}
          </button>
        );
      })}
    </div>
  );
}

function KnightsBoard({ view, me, pending, onCell }: { view: ActivityView; me: string | null; pending: { cell: number }[]; onCell(c: number): void }) {
  const n = ACTIVITY.boardSize;
  const knights = { ...(view.knights ?? {}) };
  if (me && knights[me] !== undefined && pending.length) knights[me] = pending[pending.length - 1]!.cell;
  const mine = me ? knights[me] : undefined;
  const targets = mine !== undefined && view.phase === "playing" ? new Set(knightTargets(mine, n)) : new Set<number>();
  const at = new Map(Object.entries(knights).map(([id, c]) => [c, id]));
  const coins = view.stars.filter((c) => c !== mine);
  return (
    <div className={`kn-board${view.phase === "paused" ? " paused" : ""}`} style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }} data-testid="activity-grid">
      {Array.from({ length: n * n }, (_, k) => {
        const who = at.get(k);
        const p = who ? view.players.find((x) => x.id === who) : undefined;
        const dark = (Math.floor(k / n) + (k % n)) % 2 === 1;
        const can = targets.has(k);
        return (
          <button key={k} className={`kn-sq${dark ? " dark" : ""}${can ? " can" : ""}${can && (coins.includes(k) || p) ? " take" : ""}${who === me ? " mine" : ""}`} disabled={!can} onPointerDown={() => can && onCell(k)} aria-label={`Square ${k}${p ? ` (${p.name})` : ""}${coins.includes(k) ? " coin" : ""}`}>
            {p ? <span className="kn-piece" style={{ color: p.color }}>♞</span> : coins.includes(k) ? <span className="kn-coin" aria-hidden="true" /> : null}
          </button>
        );
      })}
    </div>
  );
}

// ───────────────────────────── the next game ─────────────────────────────

function GameSummary({ lobby, runtime, theme, snapshot, registry }: { lobby: LobbyView; runtime: Runtime; theme: BoardTheme; snapshot: import("../content/snapshot.js").RuleSnapshot | null; registry: ContentRegistry | null }) {
  const st = lobby.settings;
  const make = useMemo(() => (snapshot ? () => runtime.createSession(st.gamemode, { startingBoard: st.startingBoard, seed: "preview", snapshot }) : undefined), [snapshot, runtime, st.gamemode, st.startingBoard]);
  const o = st.options;
  return (
    <div className="lb-summary">
      <div className="lb-preview">{registry || make ? <MiniBoard runtime={registry ? runtime : null} gamemode={st.gamemode} startingBoard={st.startingBoard} theme={theme} {...(make ? { make } : {})} /> : <div className="lb-board empty">Receiving the game…</div>}</div>
      <div>
        <div className="t" data-testid="lobby-gamemode">{st.gamemodeName}</div>
        <p className="muted small lb-desc">{st.gamemodeDescription}</p>
        <div className="chips">
          <span className="chip">♟ {st.startingBoardName}</span>
          <span className="chip">⏱ {st.clockName}</span>
          <span className="chip" title="Premoves and their clock cost">{o.premoves ? `⏩ ${(o.premoveCostMs / 1000).toFixed(1)} s` : "⏩ off"}</span>
          <span className="chip" title="Takebacks are never available online">↶ no takebacks</span>
          {o.assistance && <span className="chip" title="Aids for the players during play">🎓 {[o.assistance.evaluation && "eval", o.assistance.moveQuality && "marks", o.assistance.suggestions && "arrows"].filter(Boolean).join(", ") || "none"}</span>}
          <span className="chip" title="Aids shown live to spectators only; everyone can review with the engine after the game">👁 {o.spectatorAids ? [o.spectatorAids.evaluation && "eval", o.spectatorAids.moveQuality && "marks", o.spectatorAids.suggestions && "arrows"].filter(Boolean).join(", ") || "none" : "as players"}</span>
          {Object.keys(st.params).length > 0 && <span className="chip">⚙ {Object.keys(st.params).length} rule options</span>}
        </div>
      </div>
    </div>
  );
}

function HostSetup({ host, runtime, registry, theme, onClose, onError }: { host: LobbyHost; runtime: Runtime; registry: ContentRegistry; theme: BoardTheme; onClose(): void; onError(e: string): void }) {
  const st = host.settings;
  // Additions from gamemode extensions (e.g. a custom clock) are offered online too; optional
  // extensions are local-only for now.
  const def = (effectiveGamemode(registry, st.gamemode, []) ?? registry.get(st.gamemode)) as Record<string, unknown> | undefined;
  const cfg = (c: Parameters<LobbyHost["configure"]>[0]) => {
    try {
      host.configure(c);
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <div className="lb-setup panel" data-testid="lobby-setup-panel">
      <div className="lb-setup-head">
        <h2>Game setup</h2>
        <span className="muted small">Everyone in the lobby sees your choices.</span>
        <button className="btn-primary btn-sm" onClick={onClose} data-testid="lobby-setup-done">Done</button>
      </div>
      <div className="lb-setup-grid">
        <div>
          <h3>Game mode</h3>
          <GamemodePicker registry={registry} value={st.gamemode} onPick={(id) => cfg({ gamemode: id })} filter={(e) => ((e.resolved as { playModes?: string[] } | undefined)?.playModes ?? ["local"]).some((m) => m === "local" || m === "online")} compact />
          <BoardPicker runtime={runtime} registry={registry} gamemode={st.gamemode} value={st.startingBoard} onPick={(b) => cfg({ startingBoard: b })} theme={theme} />
        </div>
        <div>
          <h3>⏱ Time control</h3>
          <TimeControlPicker registry={registry} clocks={((def?.clocks ?? []) as string[])} value={st.clock} onPick={(c) => cfg({ clock: c })} />
          {((def?.parameters ?? []) as Param[]).length > 0 && (
            <>
              <h3>Rules</h3>
              <RulesEditor params={(def?.parameters ?? []) as Param[]} values={st.params as Record<string, JsonValue>} onChange={(v) => cfg({ params: v })} {...(registry ? { pieceTypes: registry.list("piece").filter((e) => e.status === "valid").map((e) => ({ id: e.id, name: String(e.resolved?.name ?? e.id) })) } : {})} />
            </>
          )}
          <h3>Game options</h3>
          <GameOptionsEditor value={st.options} online gamemode={def} onChange={(o) => cfg({ options: o })} />
        </div>
      </div>
    </div>
  );
}

function SeatsPanel({ peer, lobby, me, onError }: { peer: LobbyPeer; lobby: LobbyView; me: string | null; onError(e: string): void }) {
  const host = peer.host;
  const offers = useMemo(() => host?.botOffers() ?? [], [host, lobby.settings.contentHash]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = (f: () => void) => {
    try {
      f();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const inGame = lobby.phase === "game";
  const a = lobby.settings.autofill;
  return (
    <div className="lb-seats-panel">
      <div className="lb-seats">
          {lobby.seats.map((s) => (
            <SeatRow key={s.player} s={s} lobby={lobby} me={me} host={host} offers={offers} disabled={inGame} onClaim={(seat) => run(() => (host ? host.claimSeat(me!, seat) : peer.guest?.takeSeat(seat)))} onError={onError} />
          ))}
      </div>
      {host && !inGame && (
        <div className="lb-seat-tools" data-testid="seat-tools">
          <button className="toggle" onClick={() => run(() => host.shuffleSeats("seated"))} title="Shuffle the seated players (locked seats stay)" data-testid="seats-shuffle">🎲 Shuffle</button>
          <button className="toggle" onClick={() => run(() => host.shuffleSeats("everyone"))} title="Random seats for everyone in the lobby; the rest watch" data-testid="seats-shuffle-all">🎲 Everyone</button>
          <button className="toggle" onClick={() => run(() => host.rotateSeats())} title="Swap sides" data-testid="seats-swap">⇄ Swap</button>
          <button className="toggle" onClick={() => run(() => host.fillBots())} disabled={!offers.length} title="Bots in the empty seats" data-testid="seats-fill">🤖 Fill</button>
          <button className="toggle" onClick={() => run(() => host.clearBots())} title="Remove all bots">✕ Bots</button>
          <label className={`toggle${lobby.settings.shuffleEachGame ? " on" : ""}`} title="New random seats for every game">
            <input type="checkbox" checked={!!lobby.settings.shuffleEachGame} onChange={(e) => run(() => host.configure({ shuffleEachGame: e.target.checked }))} /> 🎲 every game
          </label>
          <div className="lb-autofill">
            <span className="small">Empty seats:</span>
            <select value={a.mode} onChange={(e) => run(() => host.configure({ autofill: { mode: e.target.value as AutofillConfig["mode"], profile: a.profile || offers[0]?.profile || "" } }))} aria-label="Fill empty seats" data-testid="autofill-mode">
              <option value="off">wait for players</option>
              <option value="default" disabled={!offers.length}>this bot</option>
              <option value="random" disabled={!offers.length}>random bots</option>
            </select>
            {a.mode === "default" && (
              <select value={a.profile} onChange={(e) => run(() => host.configure({ autofill: { profile: e.target.value } }))} aria-label="Autofill bot" data-testid="autofill-bot">
                {offers.map((o) => <option key={o.profile} value={o.profile}>{o.label}</option>)}
              </select>
            )}
            {a.mode !== "off" && (
              <label className="small" title={a.mode === "random" ? "Highest strength of random bots" : "Strength (approximate Elo)"}>
                {a.mode === "random" ? "≤" : "Elo"} <input type="number" className="elo-input" min={100} max={3500} step={50} value={a.mode === "random" ? (a.eloMax ?? 1500) : typeof a.elo === "number" ? a.elo : 1500} onChange={(e) => run(() => host.configure({ autofill: a.mode === "random" ? { eloMin: Math.max(100, Number(e.target.value) - 600), eloMax: Number(e.target.value) } : { elo: Number(e.target.value) } }))} data-testid="autofill-elo" />
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SeatRow({ s, lobby, me, host, offers, disabled, onClaim, onError }: { s: SeatView; lobby: LobbyView; me: string | null; host: LobbyHost | null; offers: { profile: string; label: string }[]; disabled: boolean; onClaim(seat: string | null): void; onError(e: string): void }) {
  const occ = s.occupant;
  const who = occ?.kind === "human" ? lobby.participants.find((p) => p.id === occ.participant) : null;
  const mineSeat = occ?.kind === "human" && occ.participant === me;
  const value = !occ ? "" : occ.kind === "human" ? `p:${occ.participant}` : `b:${occ.profile}`;
  const run = (f: () => void) => {
    try {
      f();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <div className="lb-seat" data-testid={`seat-${s.player}`}>
      <div className="lb-seat-name"><i className="swatch" style={{ background: s.color }} /> <b>{s.name}</b>{s.team ? <span className="muted tiny"> · {s.team}</span> : null}</div>
      <div className="lb-occ">
        {who ? <><ProfileAvatar avatar={who.profile.avatar} color={who.profile.color} size={22} /> {who.profile.name}</> : occ?.kind === "bot" ? <>🤖 {occ.label}{occ.elo !== undefined ? <span className="muted tiny"> {occ.elo === "max" ? "max" : `~${occ.elo}`}</span> : null}</> : <span className="muted">free</span>}
      </div>
      <div className="act">
        {!disabled && s.human !== false && (mineSeat ? (
          <button className="btn-ghost btn-sm" onClick={() => onClaim(null)} data-testid={`leave-${s.player}`}>Leave</button>
        ) : !occ ? (
          <button className="btn-secondary btn-sm" onClick={() => onClaim(s.player)} data-testid={`take-${s.player}`}>Take</button>
        ) : null)}
        {host && !disabled && (
          <>
            <select aria-label={`Who plays ${s.name}`} value={value} onChange={(e) => run(() => {
              const v = e.target.value;
              if (!v) host.assignSeat(s.player, null);
              else if (v.startsWith("p:")) host.assignSeat(s.player, { kind: "human", participant: v.slice(2) });
              else {
                const o = offers.find((x) => x.profile === v.slice(2));
                host.assignSeat(s.player, { kind: "bot", profile: v.slice(2), label: o?.label ?? "Bot", elo: 1500 });
              }
            })} data-testid={`assign-${s.player}`}>
              <option value="">— free —</option>
              {s.human !== false && <optgroup label="Players">{lobby.participants.filter((p) => !p.pending).map((p) => <option key={p.id} value={`p:${p.id}`}>{p.profile.name}</option>)}</optgroup>}
              {s.bot !== false && offers.length > 0 && <optgroup label="Bots">{offers.map((o) => <option key={o.profile} value={`b:${o.profile}`}>🤖 {o.label}</option>)}</optgroup>}
            </select>
            {occ?.kind === "bot" && (
              <input type="number" className="elo-input" aria-label={`${s.name} bot Elo`} min={100} max={3500} step={50} value={typeof occ.elo === "number" ? occ.elo : 1500} onChange={(e) => run(() => host.assignSeat(s.player, { ...occ, elo: Number(e.target.value) }))} />
            )}
            <button className={`lock${s.locked ? " on" : ""}`} onClick={() => host.lockSeat(s.player, !s.locked)} title={s.locked ? "Locked: shuffling keeps this seat" : "Lock this seat during shuffles"} aria-pressed={!!s.locked} data-testid={`lock-${s.player}`}>{s.locked ? "🔒" : "🔓"}</button>
          </>
        )}
      </div>
    </div>
  );
}

function StartPanel({ peer, lobby, me, onError, onStarted }: { peer: LobbyPeer; lobby: LobbyView; me: string | null; onError(e: string): void; onStarted(): void }) {
  const host = peer.host;
  const mine = lobby.participants.find((p) => p.id === me);
  const problems = host ? host.startProblems() : [];
  if (lobby.phase === "game") return <div className="muted small">A game is being played.</div>;
  return (
    <div className="lb-start">
      {!host && mine && (
        <label className={`toggle big${mine.ready ? " on" : ""}`}>
          <input type="checkbox" checked={mine.ready} onChange={(e) => peer.guest?.setReady(e.target.checked)} data-testid="lobby-ready" disabled={peer.status !== "connected"} /> {mine.ready ? "✓ Ready" : "I'm ready"}
        </label>
      )}
      {host && (
        <>
          <button className="btn-primary" disabled={problems.length > 0} data-testid="lobby-start" onClick={() => {
            try {
              host.startGame();
              onStarted();
            } catch (e) {
              onError((e as Error).message);
            }
          }}>Start game</button>
          {lobby.results.length > 0 && (
            <>
              <button className="btn-secondary btn-sm" onClick={() => { try { host.rematch("swap"); onStarted(); } catch (e) { onError((e as Error).message); } }} data-testid="lobby-rematch" title="Same settings, sides swapped">⇄ Rematch</button>
              <button className="btn-ghost btn-sm" onClick={() => { try { host.rematch("shuffle"); onStarted(); } catch (e) { onError((e as Error).message); } }} title="Same settings, random seats">🎲 Rematch</button>
            </>
          )}
          <span className="muted small">{problems.join(" · ")}</span>
        </>
      )}
    </div>
  );
}

// ───────────────────────────── joining ─────────────────────────────

/** "Join a lobby": the lobby code (or a link); manual invitation codes as the fallback. */
export function JoinPanel({ settings, online, initialError, onJoin, onJoinManual }: { settings: Settings; online?: boolean; initialError?: string | null; onJoin(t: JoinTarget): Promise<void>; onJoinManual(r: { transport: Promise<import("../networking/transport.js").Transport>; code: string }): void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);
  useEffect(() => setError(initialError ?? null), [initialError]);
  const [manual, setManual] = useState(false);
  const [inv, setInv] = useState("");
  const [reply, setReply] = useState<string | null>(null);
  const target = parseJoinInput(code);
  const go = () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    onJoin(target).catch((e) => setError((e as Error).message)).finally(() => setBusy(false));
  };
  return (
    <div className="lb-join">
      <form onSubmit={(e) => { e.preventDefault(); go(); }} className="lb-join-code">
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="K7QM-2XRA" aria-label="Lobby code" data-testid="join-lobby-code" autoCapitalize="characters" spellCheck={false} />
        <button className="btn-primary" type="submit" disabled={!target || busy} data-testid="join-go">{busy ? "Looking…" : "Join"}</button>
      </form>
      <p className="muted tiny">{online ? "The code (or the host's link) finds the lobby wherever your friends are." : `The code alone finds lobbies on your network${settings.relayUrl ? " and through your relay" : ""}. From elsewhere, ask for the code with an address (K7QM-2XRA@…) or a relay link.`}</p>
      {error && <div className="error small" role="alert" data-testid="join-error">{error}</div>}
      {webrtcAvailable() && (
        <details open={manual} onToggle={(e) => setManual((e.target as HTMLDetailsElement).open)}>
          <summary className="small">I have an invitation code pair instead</summary>
          <label className="small">Invitation from the host<textarea rows={3} value={inv} onChange={(e) => setInv(e.target.value)} data-testid="join-code" /></label>
          <button className="btn-secondary btn-sm" disabled={!inv.trim()} data-testid="join-answer" onClick={() => {
            try {
              const info = readInvitation(inv);
              void answerInvitation(inv, parseIceServers(settings.iceServers)).then((r) => {
                setReply(r.reply);
                onJoinManual({ transport: r.transport, code: info.secret });
              }).catch((e) => setError((e as Error).message));
            } catch (e) {
              setError((e as Error).message);
            }
          }}>Create my reply</button>
          {reply && (
            <>
              <label className="small">Send this reply to the host<textarea readOnly rows={3} value={reply} data-testid="join-reply" onFocus={(e) => e.target.select()} /></label>
              <p className="muted small" data-testid="join-waiting">Waiting for the host to paste your reply…</p>
            </>
          )}
        </details>
      )}
    </div>
  );
}

export type { ProfileCard };
