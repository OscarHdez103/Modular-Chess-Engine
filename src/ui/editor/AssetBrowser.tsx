/**
 * Asset browser: every image/sound asset of the accessible packs as a searchable gallery with
 * previews, plus importing files from the computer into a pack's assets folder (the asset
 * definition and its reference are created automatically).
 */
import { useMemo, useState } from "react";
import { assetUrl, type AssetDef } from "../assets.js";
import type { EditorWorkspace } from "./workspace.js";

export function AssetBrowser({ ws, value, onPick, packId, onClose, kinds = ["svg", "image"] }: { ws: EditorWorkspace; value?: string; onPick(id: string): void; packId: string | null; onClose(): void; kinds?: string[] }) {
  const [q, setQ] = useState("");
  const [pack, setPack] = useState<string>("");
  const [busy, setBusy] = useState<string | null>(null);
  const assets = useMemo(
    () =>
      ws.registry
        .list("asset")
        .map((e) => ({ id: e.id, packId: e.packId, name: String(e.raw.name ?? e.id), def: (ws.registry.get(e.id) ?? e.raw) as AssetDef & { type?: string } }))
        .filter((a) => kinds.includes(String(a.def.type ?? (a.def.data?.trimStart().startsWith("<") ? "svg" : "image")))),
    [ws, ws.version, kinds], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const packs = [...new Set(assets.map((a) => a.packId))];
  const shown = assets.filter((a) => (!pack || a.packId === pack) && `${a.name} ${a.id}`.toLowerCase().includes(q.toLowerCase()));
  const target = packId && ws.editablePacks().some((p) => p.id === packId) ? packId : (ws.editablePacks()[0]?.id ?? null);

  const importFiles = async (files: FileList | null) => {
    if (!files?.length || !target) return;
    let last = "";
    for (const f of [...files]) {
      setBusy(`Importing ${f.name}…`);
      try {
        const isText = /\.svg$/i.test(f.name);
        last = await ws.importAsset(target, f.name, isText ? { text: await f.text() } : { base64: await toBase64(f) });
      } catch (e) {
        setBusy(`⚠ ${(e as Error).message}`);
        return;
      }
    }
    setBusy(null);
    if (last) onPick(last);
  };

  return (
    <div className="modal" role="dialog" aria-label="Choose an asset" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ed-dialog wide ed-assets" data-testid="asset-browser">
        <div className="ed-assets-head">
          <h3>Choose an image</h3>
          <input autoFocus type="search" placeholder="Search assets…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={pack} onChange={(e) => setPack(e.target.value)} aria-label="Pack">
            <option value="">All packs</option>
            {packs.map((p) => <option key={p} value={p}>{String(ws.registry.packs.get(p)?.manifest?.name ?? p)}</option>)}
          </select>
          <label className={`btn-primary btn-sm ed-upload${target ? "" : " disabled"}`} title={target ? `Copies the file into ${target}/assets and creates its asset definition` : "Create a pack first"}>
            ⤒ Import file…
            <input type="file" hidden multiple accept=".svg,.png,.jpg,.jpeg,.gif,.webp" disabled={!target} data-testid="asset-import" onChange={(e) => void importFiles(e.target.files)} />
          </label>
        </div>
        <div
          className="ed-asset-grid"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void importFiles(e.dataTransfer.files);
          }}
        >
          {shown.map((a) => {
            const url = assetUrl(a.def, { fill: "#ece9e4", outline: "#262421", detail: "#262421" });
            return (
              <button key={a.id} className={a.id === value ? "on" : ""} onClick={() => onPick(a.id)} title={a.id} data-asset={a.id}>
                <span className="thumb">{url ? <img src={url} alt="" /> : <span className="muted small">no preview</span>}</span>
                <span className="nm">{a.name}</span>
                <code>{a.packId}</code>
              </button>
            );
          })}
          {shown.length === 0 && <div className="muted pad">No assets found. Drop image files here or use “Import file…”.</div>}
        </div>
        <div className="ed-dlg-actions">
          {busy && <span className="muted small" role="status">{busy}</span>}
          {target && <span className="muted small">Imports go to <code>{target}/assets/</code></span>}
          <button className="btn-ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

/** File contents as base64 (no data: prefix). */
export function toBase64(f: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}
