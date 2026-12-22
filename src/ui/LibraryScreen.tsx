/**
 * Saved games and game history (spec §25, Phase 6A): continue, replay, rename, export, delete and
 * import games; the local profile with its avatar and statistics.
 */
import { imageToAvatar } from "./ProfileScreen.js";
import { BackButton, ScreenHeader } from "./BackButton.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Runtime } from "../runtime/bootstrap.js";
import type { GameLibrary, Profile, ProfileStore } from "../persistence/store.js";
import type { SaveKind, SaveMeta, SavedGame } from "../persistence/save.js";
import { restoreGame } from "../persistence/save.js";
import { exportPgn } from "../persistence/pgn.js";
import { importGameText } from "../persistence/importers.js";
import { downloadText, fileStem, pickFile } from "./download.js";

type Filter = "all" | "playing" | "manual" | "finished" | "imported" | "study";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "playing", label: "In progress" },
  { id: "manual", label: "Saved" },
  { id: "finished", label: "Finished" },
  { id: "imported", label: "Imported" },
  { id: "study", label: "Studies" },
];
const AVATARS = ["♟️", "♞", "♛", "♜", "🦉", "🐉", "🦊", "🐺", "🦁", "🐢", "🤖", "👑", "⭐", "🔥", "🌙", "🎲"];

function matches(m: SaveMeta, f: Filter): boolean {
  if (f === "all") return true;
  if (f === "playing") return !m.result && m.kind !== "study";
  if (f === "finished") return !!m.result && m.kind !== "imported";
  return m.kind === f;
}

const KIND_LABEL: Record<SaveKind, string> = { autosave: "Autosave", manual: "Saved", finished: "Finished", imported: "Imported", study: "Study" };

function when(t: number): string {
  const d = Date.now() - t;
  if (d < 60_000) return "just now";
  if (d < 3_600_000) return `${Math.round(d / 60_000)} min ago`;
  if (d < 86_400_000) return `${Math.round(d / 3_600_000)} h ago`;
  return new Date(t).toLocaleDateString();
}

const GLYPH: Record<string, string> = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙", k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };

/** Small board from the position's FEN (8×8 boards; other games show their gamemode initial). */
function MiniBoard({ fen, label }: { fen?: string; label: string }) {
  const rows = fen?.split(" ")[0]?.split("/");
  if (!rows || rows.length !== 8) return <div className="mini-board none" aria-hidden>{label.slice(0, 1).toUpperCase()}</div>;
  const cells: { c: string; dark: boolean }[] = [];
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) for (let k = 0; k < Number(ch); k++) cells.push({ c: "", dark: (r + f++) % 2 === 1 });
      else cells.push({ c: GLYPH[ch] ?? "•", dark: (r + f++) % 2 === 1 });
    }
  });
  if (cells.length !== 64) return <div className="mini-board none" aria-hidden>{label.slice(0, 1).toUpperCase()}</div>;
  return <div className="mini-board" aria-hidden>{cells.map((x, i) => <span key={i} className={x.dark ? "d" : "l"}>{x.c}</span>)}</div>;
}

export function LibraryScreen({ runtime, library, profiles, onOpen, onBack }: { runtime: Runtime; library: GameLibrary; profiles: ProfileStore; onOpen: (g: SavedGame, asCopy?: boolean) => void; onBack: () => void }) {
  const [list, setList] = useState<SaveMeta[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [pasting, setPasting] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [allProfiles, setAllProfiles] = useState<Profile[]>([]);
  const [editProfile, setEditProfile] = useState(false);

  const [confirmClear, setConfirmClear] = useState<boolean | "profile">(false);
  const refresh = useCallback(async () => {
    const p = await profiles.active();
    await library.adoptUnowned(p.id);
    // Each profile has its own saved games, autosaves and history.
    setList(await library.list(p.id));
    setProfile(p);
    setAllProfiles(await profiles.list());
  }, [library, profiles]);
  useEffect(() => void refresh(), [refresh]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list ?? []).filter((m) => matches(m, filter) && (!q || `${m.name} ${m.gamemodeName} ${m.players.map((p) => p.name).join(" ")}`.toLowerCase().includes(q)));
  }, [list, filter, query]);

  const act = async (f: () => Promise<void> | void, ok?: string) => {
    try {
      await f();
      if (ok) setMessage({ text: ok });
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    }
    await refresh();
  };

  const exportGame = (m: SaveMeta, kind: "game" | "pgn") =>
    act(async () => {
      const g = await library.load(m.id);
      if (kind === "game") return downloadText(`${fileStem(m.name)}.mcgame.json`, JSON.stringify(g));
      const r = restoreGame(runtime, g);
      if (r.session.currentFen() === null) throw new Error("This gamemode has no PGN notation; export the game file instead.");
      downloadText(`${fileStem(m.name)}.pgn`, exportPgn(r.session, {}, new Map(Object.entries(g.annotations ?? {}).map(([k, v]) => [Number(k), String(v)]))), "application/x-chess-pgn");
    });

  const importText = (text: string, name?: string) =>
    act(async () => {
      const r = importGameText(runtime, text, name);
      const owner = profile?.id ?? profiles.activeId;
      if (owner) r.game.meta.profile = owner;
      await library.put(r.game);
      setMessage(r.warning ? { text: r.warning, error: true } : { text: `Imported “${r.game.meta.name}”.` });
      setFilter("all");
    });

  const importFile = async () => {
    const f = await pickFile(".json,.pgn,.fen,.txt,.mcgame");
    if (!f) return;
    await importText(new TextDecoder().decode(f.data), f.name.toLowerCase().endsWith(".json") ? undefined : f.name.replace(/\.[^.]+$/, ""));
  };

  const stats = profile?.stats;
  const pct = stats && stats.games ? Math.round(((stats.wins + stats.draws / 2) / stats.games) * 100) : null;
  const topModes = stats ? Object.values(stats.byGamemode).sort((a, b) => b.games - a.games).slice(0, 4) : [];

  // One "⋯" menu at a time; clicking elsewhere closes it.
  useEffect(() => {
    const close = (e: PointerEvent) => {
      for (const d of document.querySelectorAll<HTMLDetailsElement>("details.more[open]")) if (!d.contains(e.target as Node)) d.open = false;
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  return (
    <div className="library" data-testid="library">
      <ScreenHeader back={<BackButton onClick={onBack} testId="library-back" />} title="Saved games">
          <button className="btn-secondary btn-sm" onClick={() => void importFile()} data-testid="library-import">⤒ Import file</button>
          <button className="btn-secondary btn-sm" onClick={() => setPasting(pasting === null ? "" : null)} data-testid="library-paste">Paste PGN / FEN</button>
      </ScreenHeader>

      {profile && (
        <section className="profile-card" data-testid="profile-card">
          <div className="avatar">{profile.avatar.startsWith("data:") ? <img src={profile.avatar} alt="" /> : profile.avatar}</div>
          <div className="who">
            <div className="name" data-testid="profile-name">{profile.name}</div>
            <div className="muted small">
              {stats?.games ? <>{stats.games} games · <b className="win">{stats.wins}</b> W · <b className="loss">{stats.losses}</b> L · <b>{stats.draws}</b> D{pct !== null ? ` · ${pct}%` : ""}</> : "No finished games yet: statistics count games against one opponent (bot or local human)."}
            </div>
            {topModes.length > 0 && <div className="modes small">{topModes.map((g) => <span key={g.name} className="chip">{g.name} {g.wins}/{g.draws}/{g.losses}</span>)}</div>}
          </div>
          <div className="row">
            {allProfiles.length > 1 && (
              <select value={profile.id} aria-label="Profile" onChange={(e) => void act(() => profiles.select(e.target.value))} data-testid="profile-select">
                {allProfiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
            <button className="btn-ghost btn-sm" onClick={() => setEditProfile(!editProfile)} data-testid="profile-edit">Edit</button>
            <button className="btn-ghost btn-sm" onClick={() => void act(async () => { const p = await profiles.create(`Player ${allProfiles.length + 1}`); await profiles.select(p.id); })} data-testid="profile-new">+ Profile</button>
          </div>
          {editProfile && (
            <div className="profile-edit">
              <label>Name <input defaultValue={profile.name} maxLength={40} data-testid="profile-name-input" onBlur={(e) => void act(() => profiles.update(profile.id, { name: e.target.value }))} /></label>
              <div className="avatars">
                {AVATARS.map((a) => <button key={a} className={a === profile.avatar ? "sel" : ""} onClick={() => void act(() => profiles.update(profile.id, { avatar: a }))}>{a}</button>)}
                <button className="btn-ghost btn-sm" title="Any picture or photo; it is cropped to a square and reduced to 128×128" onClick={() => void act(async () => {
                  const f = await pickFile("image/*");
                  if (!f) return;
                  await profiles.update(profile.id, { avatar: await imageToAvatar(f.data, f.type) });
                })}>Image…</button>
              </div>
              {allProfiles.length > 1 && (confirmClear === "profile" ? (
                <span className="confirm" role="alertdialog">Delete “{profile.name}” with its statistics and its {list?.length ?? 0} saved games? <button className="btn-danger btn-sm" onClick={() => void act(async () => { await library.removeAllOf(profile.id); await profiles.remove(profile.id); setConfirmClear(false); })}>Delete</button> <button className="btn-ghost btn-sm" onClick={() => setConfirmClear(false)}>Cancel</button></span>
              ) : <button className="btn-danger btn-sm" onClick={() => setConfirmClear("profile")}>Delete profile</button>)}
            </div>
          )}
        </section>
      )}
      {profile && (list?.length ?? 0) > 0 && (
        <div className="library-clear">
          {confirmClear === true ? (
            <span className="confirm" role="alertdialog" aria-label="Confirm deleting saved games" data-testid="library-clear-confirm">
              Delete all {list!.length} saved games of {profile.name} (autosaves, saves, history and imports)? Statistics are kept.{" "}
              <button className="btn-danger btn-sm" onClick={() => void act(async () => { const n = await library.removeAllOf(profile.id); setConfirmClear(false); setMessage({ text: `Deleted ${n} saved games of ${profile.name}.` }); })} data-testid="library-clear-yes">Delete all</button>{" "}
              <button className="btn-ghost btn-sm" onClick={() => setConfirmClear(false)}>Cancel</button>
            </span>
          ) : (
            <button className="btn-ghost btn-sm" onClick={() => setConfirmClear(true)} data-testid="library-clear">🗑 Delete all saved games of {profile.name}…</button>
          )}
        </div>
      )}

      {pasting !== null && (
        <form className="paste-box" onSubmit={(e) => { e.preventDefault(); void importText(pasting).then(() => setPasting(null)); }}>
          <textarea value={pasting} onChange={(e) => setPasting(e.target.value)} rows={5} placeholder="Paste a PGN game, a FEN position or a Modular Chess game file" aria-label="Game text" data-testid="paste-text" />
          <div className="row"><button className="btn-primary btn-sm" type="submit" disabled={!pasting.trim()} data-testid="paste-import">Import</button><button type="button" className="btn-ghost btn-sm" onClick={() => setPasting(null)}>Cancel</button></div>
        </form>
      )}
      {message && <div className={message.error ? "notice error" : "notice"} data-testid="library-message">{message.text}</div>}

      <div className="library-tools">
        <div className="tabs" role="tablist">
          {FILTERS.map((f) => {
            const n = (list ?? []).filter((m) => matches(m, f.id)).length;
            return <button key={f.id} role="tab" aria-selected={filter === f.id} className={filter === f.id ? "sel" : ""} onClick={() => setFilter(f.id)} data-testid={`library-filter-${f.id}`}>{f.label}{n ? <span className="count">{n}</span> : null}</button>;
          })}
        </div>
        <input type="search" placeholder="Search games, gamemodes, players…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search games" />
      </div>

      {list === null ? <p className="muted">Loading…</p> : shown.length === 0 ? (
        <div className="library-empty muted">{list.length ? "No games match." : "No games yet. Games are saved automatically while you play; use 💾 Save in a game for a named save, or import a PGN."}</div>
      ) : (
        <ul className="game-list" data-testid="game-list">
          {shown.map((m) => (
            <li key={m.id} className="game-card" data-testid={`game-${m.id}`}>
              <MiniBoard fen={m.preview} label={m.gamemodeName} />
              <div className="info">
                {renaming?.id === m.id ? (
                  <form onSubmit={(e) => { e.preventDefault(); void act(() => library.rename(m.id, renaming.name)).then(() => setRenaming(null)); }}>
                    <input value={renaming.name} onChange={(e) => setRenaming({ id: m.id, name: e.target.value })} maxLength={120} autoFocus aria-label="New name" data-testid="rename-input" onBlur={() => setRenaming(null)} />
                  </form>
                ) : <div className="title">{m.name}</div>}
                <div className="gc-players">
                  {m.players.map((p) => <span key={p.id} className="player-chip"><i style={{ background: p.color }} />{p.name}{p.controller.startsWith("bot") ? " 🤖" : ""}</span>)}
                </div>
                <div className="meta muted small">
                  <span className={`kind k-${m.kind}`}>{KIND_LABEL[m.kind]}</span> {m.gamemodeName} · {m.plies} {m.plies === 1 ? "move" : "moves"} · {when(m.updatedAt)}
                  {m.result ? <> · <b data-testid="game-result">{m.result}</b></> : null}
                </div>
              </div>
              <div className="actions">
                <button className="btn-primary btn-sm" onClick={() => void act(async () => onOpen(await library.load(m.id)))} data-testid="game-open">{m.result ? "Replay" : "Continue"}</button>
                <details className="more">
                  <summary className="btn-ghost btn-sm" aria-label="More actions">⋯</summary>
                  <div className="more-menu">
                    {m.result ? null : <button onClick={() => void act(async () => onOpen(await library.load(m.id), true))}>Continue as a copy</button>}
                    <button onClick={() => setRenaming({ id: m.id, name: m.name })} data-testid="game-rename">Rename</button>
                    <button onClick={() => void exportGame(m, "game")} data-testid="game-export">Export game file</button>
                    {m.preview && <button onClick={() => void exportGame(m, "pgn")} data-testid="game-export-pgn">Export PGN</button>}
                    {m.preview && <button onClick={() => void act(() => navigator.clipboard?.writeText(m.preview!), "FEN copied.")}>Copy FEN</button>}
                    {confirmDelete === m.id
                      ? <button className="danger" onClick={() => void act(() => library.remove(m.id)).then(() => setConfirmDelete(null))} data-testid="game-delete-confirm">Really delete</button>
                      : <button className="danger" onClick={() => setConfirmDelete(m.id)} data-testid="game-delete">Delete</button>}
                  </div>
                </details>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
