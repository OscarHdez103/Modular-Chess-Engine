/**
 * Electron main process (desktop shell, spec §2/§36). Loads the same renderer bundle as the web
 * build and provides real filesystem access through a narrow IPC surface: settings and the user's
 * custom content packs under the application folder. Built-in packs are bundled read-only.
 */
import { app, BrowserWindow, ipcMain, shell } from "electron";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { safeRelativePath } from "../../content/fs.js";
import * as path from "node:path";
import { guardAppContent } from "../builtin-guard.js";
import { NodeLanBridge } from "../lan.js";
import type { LanListening } from "../../networking/routes.js";
import type { Transport } from "../../networking/transport.js";

const ROOT = process.env.MODULAR_CHESS_ROOT ?? path.resolve(__dirname, "../..");
const SETTINGS = path.join(ROOT, "settings", "settings.json");
const CUSTOM = path.join(ROOT, "content", "custom");

// The multi-threaded Fairy-Stockfish build needs SharedArrayBuffer (the renderer loads from file://).
app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");

// Built-in packs: verify the folder against the protected copy and restore it if damaged.
try {
  guardAppContent(ROOT, (m) => console.warn(m));
} catch (e) {
  console.warn(`Built-in content check failed: ${(e as Error).message}`);
}

function walk(dir: string, base = dir): Record<string, string> {
  const out: Record<string, string> = {};
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const f of names) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) Object.assign(out, walk(p, base));
    else if (/\.(json|svg|png|jpe?g|gif|webp|wav|ogg|mp3)$/i.test(f)) out[path.relative(base, p).split(path.sep).join("/")] = readFileSync(p, /\.json$|\.svg$/i.test(f) ? "utf8" : "base64");
  }
  return out;
}

ipcMain.handle("settings:load", () => {
  try {
    return JSON.parse(readFileSync(SETTINGS, "utf8"));
  } catch {
    return null;
  }
});
ipcMain.handle("settings:save", (_e, s: unknown) => {
  mkdirSync(path.dirname(SETTINGS), { recursive: true });
  writeFileSync(SETTINGS, JSON.stringify(s, null, 2));
});
ipcMain.handle("content:custom", () => walk(CUSTOM));
/** Editor writes to the user's custom packs only (paths are checked: no escape from content/custom). */
function customPath(rel: string): string {
  const p = path.join(CUSTOM, ...safeRelativePath(rel).split("/"));
  if (!p.startsWith(CUSTOM + path.sep)) throw new Error(`Path "${rel}" is outside the custom content folder`);
  return p;
}
ipcMain.handle("content:write", (_e, rel: string, text: string, base64?: boolean) => {
  const p = customPath(rel);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, base64 ? Buffer.from(text, "base64") : text);
});
ipcMain.handle("content:remove", (_e, rel: string) => rmSync(customPath(rel), { recursive: true, force: true }));
ipcMain.handle("content:mkdir", (_e, rel: string) => mkdirSync(customPath(rel), { recursive: true }));
// Local data (saved games, history, profiles): small key → JSON files under data/ (keys checked).
const DATA = path.join(ROOT, "data");
function dataPath(key: string): string {
  if (!/^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/i.test(key) || key.length > 200) throw new Error(`Invalid storage key "${key.slice(0, 60)}"`);
  const p = path.join(DATA, ...key.split("/")) + ".json";
  if (!p.startsWith(DATA + path.sep)) throw new Error("Key outside the data folder");
  return p;
}
ipcMain.handle("kv:get", (_e, key: string) => {
  try {
    return readFileSync(dataPath(key), "utf8");
  } catch {
    return null;
  }
});
ipcMain.handle("kv:set", (_e, key: string, value: string) => {
  const p = dataPath(key);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, value);
});
ipcMain.handle("kv:remove", (_e, key: string) => rmSync(dataPath(key), { force: true }));
ipcMain.handle("kv:list", (_e, prefix: string) => Object.keys(walkData(DATA)).filter((k) => k.startsWith(prefix)));
function walkData(dir: string, base = dir, out: Record<string, true> = {}): Record<string, true> {
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const f of names) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) walkData(p, base, out);
    else if (f.endsWith(".json")) out[path.relative(base, p).split(path.sep).join("/").replace(/\.json$/, "")] = true;
  }
  return out;
}
ipcMain.on("app:exit", () => app.quit());

// Multiplayer lobbies on the local network: the renderer's lobby host owns the game; this process
// only listens and relays connections (and answers discovery for the lobby's code hash).
const lan = new NodeLanBridge();
const lanListens = new Map<string, LanListening>();
const lanConns = new Map<string, Transport>();
let lanSeq = 0;
ipcMain.handle("lan:listen", async (e, id: string) => {
  const lid = `l${++lanSeq}`;
  const l = await lan.listen(String(id), (c) => {
    const conn = `c${++lanSeq}`;
    lanConns.set(conn, c.transport);
    e.sender.send("lan:event", { kind: "open", lid, conn, remote: c.remote });
    c.transport.onMessage((text) => !e.sender.isDestroyed() && e.sender.send("lan:event", { kind: "msg", conn, text }));
    c.transport.onClose((reason) => {
      lanConns.delete(conn);
      if (!e.sender.isDestroyed()) e.sender.send("lan:event", { kind: "close", conn, reason });
    });
  });
  lanListens.set(lid, l);
  return { lid, port: l.port, addresses: l.addresses };
});
ipcMain.handle("lan:stop", (_e, lid: string) => {
  lanListens.get(lid)?.stop();
  lanListens.delete(lid);
});
ipcMain.on("lan:send", (_e, conn: string, text: string) => {
  try {
    lanConns.get(conn)?.send(String(text));
  } catch {
    /* closed */
  }
});
ipcMain.on("lan:close", (_e, conn: string, reason: string) => lanConns.get(conn)?.close(String(reason)));
ipcMain.handle("lan:discover", (_e, id: string, ms: number) => lan.discover(String(id), Math.min(3000, Number(ms) || 800)));
/** Shows a content file (or folder) in the system file manager. */
ipcMain.on("content:reveal", (_e, builtin: boolean, rel: string) => {
  const base = builtin ? path.join(ROOT, "content", "builtin") : CUSTOM;
  const p = path.join(base, ...safeRelativePath(rel).split("/"));
  if (!p.startsWith(base + path.sep)) return;
  shell.showItemInFolder(p);
});

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1360,
    height: 920,
    backgroundColor: "#302e2b",
    title: "Modular Chess",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setMenuBarVisibility(false);
  if (process.env.MODULAR_CHESS_DEV_URL) void win.loadURL(process.env.MODULAR_CHESS_DEV_URL);
  else void win.loadFile(path.join(ROOT, "dist", "renderer", "index.html"));
}

void app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
