/**
 * The local profile (spec §25/§28): name, picture, colour and a short public line; statistics and
 * personal game history. Profiles are local: no account. Lobbies see the public part (name,
 * picture, colour, line, totals) and tell players apart by the profile's random identity.
 */
import { BackButton, ScreenHeader } from "./BackButton.js";
import { useCallback, useEffect, useState } from "react";
import type { GameLibrary, OpponentKind, Profile, ProfileStats, ProfileStore, Tally } from "../persistence/store.js";
import type { SaveMeta } from "../persistence/save.js";
import { pickFile } from "./download.js";

const AVATARS = ["♟️", "♞", "♛", "♜", "🦉", "🐉", "🦊", "🐺", "🦁", "🐢", "🤖", "👑", "⭐", "🔥", "🌙", "🎲", "🐙", "🦄", "🍀", "⚡"];
const COLORS = ["#6a9f3c", "#1c7ed6", "#e8590c", "#ae3ec9", "#e03131", "#0c8599", "#f08c00", "#495057"];

export function ProfileAvatar({ avatar, color, size = 56 }: { avatar: string; color?: string; size?: number }) {
  return (
    <span className="pf-avatar" style={{ width: size, height: size, fontSize: size * 0.55, boxShadow: color ? `0 0 0 3px ${color}` : undefined }}>
      {avatar.startsWith("data:") ? <img src={avatar} alt="" /> : avatar}
    </span>
  );
}

/**
 * Turns any picked picture (phone photos too: large, rotated, HEIC where the browser decodes it)
 * into a small square PNG data URL, cropped to the centre (keeps profiles light to share).
 */
export async function imageToAvatar(data: Uint8Array, type: string, size = 128): Promise<string> {
  const blob = new Blob([data as Uint8Array<ArrayBuffer>], type ? { type } : {});
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const draw = (img: CanvasImageSource, w: number, h: number) => {
    const s = Math.min(w, h);
    g.imageSmoothingQuality = "high";
    g.drawImage(img, (w - s) / 2, (h - s) / 2, s, s, 0, 0, size, size);
  };
  try {
    // Decodes without a data URL (fast for big photos) and applies the photo's orientation.
    const bmp = await createImageBitmap(blob);
    draw(bmp, bmp.width, bmp.height);
    bmp.close();
  } catch {
    let bin = "";
    for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("This file is not a picture this browser can read (try a JPEG or PNG)."));
      img.src = `data:${type || "image/jpeg"};base64,${btoa(bin)}`;
    });
    draw(img, img.naturalWidth, img.naturalHeight);
  }
  return c.toDataURL("image/png");
}

export function ProfileScreen({ profiles, library, onBack, backLabel, onOpenGame, onChanged }: { profiles: ProfileStore; library: GameLibrary; onBack: () => void; backLabel?: string; onOpenGame?: (id: string) => void; onChanged?: (p: Profile) => void }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [all, setAll] = useState<Profile[]>([]);
  const [games, setGames] = useState<SaveMeta[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  const [confirm, setConfirm] = useState<"games" | "profile" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    const p = await profiles.active();
    await library.adoptUnowned(p.id);
    setProfile({ ...p });
    setAll(await profiles.list());
    // Each profile has its own saved games (switching profiles shows the other's).
    const mine = await library.list(p.id);
    setSaved(mine.length);
    setGames(mine.filter((m) => m.result && m.kind !== "imported").slice(0, 30));
    onChanged?.(p);
  }, [profiles, library]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => void refresh(), [refresh]);
  const act = async (f: () => Promise<unknown>) => {
    try {
      setError(null);
      await f();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!profile) return null;
  const s = profile.stats;
  const pct = s.games ? Math.round(((s.wins + s.draws / 2) / s.games) * 100) : null;
  const modes = Object.entries(s.byGamemode).sort((a, b) => b[1].games - a[1].games);
  const opponents = Object.entries(s.byOpponent).sort((a, b) => b[1].games - a[1].games);
  const oppName = (k: string) => (k.startsWith("bot:") ? `🤖 ${k.slice(4).split("/").pop()}` : k.startsWith("human:") ? `👥 ${k.slice(6)}` : k === "human" ? "👤 Local player" : k);
  return (
    <div className="profile-screen" data-testid="profile-screen">
      <ScreenHeader back={<BackButton label={backLabel ?? "Menu"} onClick={onBack} testId="profile-back" />} title="Profile">
          {all.length > 1 && (
            <select value={profile.id} aria-label="Profile" onChange={(e) => void act(() => profiles.select(e.target.value))} data-testid="profile-switch">
              {all.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <button className="btn-ghost btn-sm" onClick={() => void act(async () => profiles.create(`Player ${all.length + 1}`))}>+ New profile</button>
      </ScreenHeader>
      {error && <div className="error small" role="alert">{error}</div>}
      <div className="pf-grid">
        <section className="lb-card pf-card">
          <div className="pf-hero">
            <ProfileAvatar avatar={profile.avatar} color={profile.color} size={88} />
            <div className="pf-who">
              <input className="pf-name" defaultValue={profile.name} key={`n${profile.id}`} maxLength={40} aria-label="Name" data-testid="pf-name" onBlur={(e) => void act(() => profiles.update(profile.id, { name: e.target.value }))} />
              <input className="pf-motto" defaultValue={profile.motto ?? ""} key={`m${profile.id}`} maxLength={100} placeholder="A short line others see in lobbies" aria-label="Public line" data-testid="pf-motto" onBlur={(e) => void act(() => profiles.update(profile.id, { motto: e.target.value }))} />
              <div className="muted tiny" title="Lobbies tell players apart by this random identity, not by name">ID {profile.identity?.slice(1, 9)}</div>
            </div>
          </div>
          <h4>Picture</h4>
          <div className="avatars">
            {AVATARS.map((a) => <button key={a} className={a === profile.avatar ? "sel" : ""} onClick={() => void act(() => profiles.update(profile.id, { avatar: a }))} aria-label={`Avatar ${a}`}>{a}</button>)}
            <button className="btn-ghost btn-sm" title="Any image; it is cropped and reduced to 128×128" data-testid="pf-image" onClick={() => void act(async () => {
              const f = await pickFile("image/*");
              if (!f) return;
              const type = f.type || (/\.png$/i.test(f.name) ? "image/png" : /\.gif$/i.test(f.name) ? "image/gif" : /\.webp$/i.test(f.name) ? "image/webp" : "image/jpeg");
              await profiles.update(profile.id, { avatar: await imageToAvatar(f.data, type) });
            })}>🖼 Image…</button>
          </div>
          <h4>Colour</h4>
          <div className="pf-colors">
            {COLORS.map((c) => <button key={c} className={c === profile.color ? "sel" : ""} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => void act(() => profiles.update(profile.id, { color: c }))} />)}
          </div>
          {all.length > 1 && (confirm === "profile" ? (
            <div className="confirm" role="alertdialog">Delete “{profile.name}”, its statistics and its {saved} saved games? <button className="btn-danger btn-sm" onClick={() => void act(async () => { await library.removeAllOf(profile.id); await profiles.remove(profile.id); setConfirm(null); })} data-testid="pf-delete-profile-yes">Delete</button> <button className="btn-ghost btn-sm" onClick={() => setConfirm(null)}>Cancel</button></div>
          ) : <button className="btn-danger btn-sm" onClick={() => setConfirm("profile")} data-testid="pf-delete-profile">Delete this profile</button>)}
        </section>
        <section className="lb-card">
          <h3>Statistics</h3>
          <div className="pf-tiles" data-testid="pf-stats">
            <div><b>{s.games}</b><span>games</span></div>
            <div className="win"><b>{s.wins}</b><span>wins</span></div>
            <div><b>{s.draws}</b><span>draws</span></div>
            <div className="loss"><b>{s.losses}</b><span>losses</span></div>
            <div><b>{pct === null ? "–" : `${pct}%`}</b><span>score</span></div>
          </div>
          {modes.length > 0 && (
            <table className="pf-table">
              <thead><tr><th>Game mode</th><th>Games</th><th>W</th><th>D</th><th>L</th></tr></thead>
              <tbody>{modes.map(([id, m]) => <tr key={id}><td>{m.name}</td><td>{m.games}</td><td>{m.wins}</td><td>{m.draws}</td><td>{m.losses}</td></tr>)}</tbody>
            </table>
          )}
          {opponents.length > 0 && (
            <table className="pf-table">
              <thead><tr><th>Opponent</th><th>Games</th><th>W</th><th>D</th><th>L</th></tr></thead>
              <tbody>{opponents.map(([k, m]) => <tr key={k}><td>{oppName(k)}</td><td>{m.games}</td><td>{m.wins}</td><td>{m.draws}</td><td>{m.losses}</td></tr>)}</tbody>
            </table>
          )}
          {!s.games && <p className="muted small">Finished games with one player on this device (against bots, local or online opponents) count here.</p>}
          {s.games > 0 && <DetailedStats s={s} />}
        </section>
        <section className="lb-card">
          <h3>Recent games</h3>
          {games.length === 0 && <p className="muted small">No finished games yet.</p>}
          {note && <p className="muted small" role="status">{note}</p>}
          {saved > 0 && (confirm === "games" ? (
            <div className="confirm" role="alertdialog" data-testid="pf-clear-confirm">
              Delete all {saved} saved games of {profile.name} (autosaves, saves, history and imports)? Statistics are kept and other profiles are not affected.{" "}
              <button className="btn-danger btn-sm" data-testid="pf-clear-yes" onClick={() => void act(async () => { const n = await library.removeAllOf(profile.id); setConfirm(null); setNote(`Deleted ${n} saved games.`); })}>Delete all</button>{" "}
              <button className="btn-ghost btn-sm" onClick={() => setConfirm(null)}>Cancel</button>
            </div>
          ) : <button className="btn-ghost btn-sm" onClick={() => setConfirm("games")} data-testid="pf-clear">🗑 Delete all saved games ({saved})…</button>)}
          <ul className="pf-games" data-testid="pf-games">
            {games.map((g) => (
              <li key={g.id}>
                <button className="link" onClick={() => onOpenGame?.(g.id)} disabled={!onOpenGame}>
                  <span>{g.tags?.includes("online") ? "👥 " : ""}{g.gamemodeName}</span>
                  <span className="muted small">{g.players.filter((p) => p.controller !== "automation").map((p) => p.name).join(" vs ")}</span>
                  <span className="small">{g.result}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

const fmtDuration = (ms: number) => {
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
const KIND_LABEL: Record<OpponentKind, string> = { bot: "🤖 Against bots", local: "👤 On this device", online: "👥 Online" };

/** The detailed statistics under the main tiles (only what was recorded; nothing assumes standard chess). */
function DetailedStats({ s }: { s: ProfileStats }) {
  const tally = (t: Tally | undefined) => (t ? `${t.games} games · ${t.wins} W · ${t.draws} D · ${t.losses} L` : "–");
  const most = Object.values(s.byGamemode).sort((a, b) => b.games - a.games)[0];
  const rows: [string, string][] = [
    ["Current winning streak", String(s.streak?.current ?? 0)],
    ["Longest winning streak", String(s.streak?.longest ?? 0)],
    ...(s.playMs !== undefined ? [["Time played", fmtDuration(s.playMs)] as [string, string]] : []),
    ...(s.moves !== undefined ? [["Moves played", String(s.moves)] as [string, string]] : []),
    ...(s.captures !== undefined ? [["Captures", String(s.captures)] as [string, string]] : []),
    ...(s.promotions !== undefined ? [["Promotions and piece changes", String(s.promotions)] as [string, string]] : []),
    ...(most ? [["Most played", `${most.name} (${most.games})`] as [string, string]] : []),
    ...(s.bestBotWin ? [["Strongest bot beaten", `${s.bestBotWin.name}${s.bestBotWin.elo !== undefined ? ` (${s.bestBotWin.elo} Elo)` : ""} · ${s.bestBotWin.gamemode}`] as [string, string]] : []),
    ...(["bot", "local", "online"] as OpponentKind[]).filter((k) => s.byKind?.[k]).map((k) => [KIND_LABEL[k], tally(s.byKind![k])] as [string, string]),
  ];
  const modes = Object.entries(s.byGamemode).filter(([, m]) => m.kinds && Object.keys(m.kinds).length).sort((a, b) => b[1].games - a[1].games);
  return (
    <div className="pf-details" data-testid="pf-details">
      <h4>More statistics</h4>
      <dl className="pf-dl">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {modes.length > 0 && (
        <table className="pf-table">
          <thead><tr><th>Game mode by opponent</th><th>🤖 W/D/L</th><th>👤 W/D/L</th><th>👥 W/D/L</th></tr></thead>
          <tbody>{modes.map(([id, m]) => <tr key={id}><td>{m.name}</td>{(["bot", "local", "online"] as OpponentKind[]).map((k) => <td key={k}>{m.kinds?.[k] ? `${m.kinds[k]!.wins}/${m.kinds[k]!.draws}/${m.kinds[k]!.losses}` : "–"}</td>)}</tr>)}</tbody>
        </table>
      )}
      {s.playMs === undefined && <p className="muted tiny">Games finished before these statistics existed only count in the totals above.</p>}
    </div>
  );
}
