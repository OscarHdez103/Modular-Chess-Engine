/**
 * Renderer entry (web build and Electron renderer). Composes the UI with platform services:
 * built-in content is bundled into the renderer; on the desktop, settings and the user's custom
 * packs come from the main process through the preload bridge, in the browser from localStorage.
 */
import { createRoot } from "react-dom/client";
import builtin from "virtual:builtin-content";
import type { LocalAiBridge } from "../../authoring/backends.js";
import docs from "virtual:docs";
import { ReadOnlyFileSystem } from "../../content/fs.js";
import type { ContentSource } from "../../content/loader.js";
import { App } from "../../ui/App.js";
import type { PlatformServices, Settings } from "../../ui/settings.js";
import "../../ui/styles.css";
import { MemoryFileSystem, PersistedFileSystem } from "../memory-fs.js";
import { workerUciTransport } from "./uci-worker.js";
import { RemoteGenericEngine, type Port } from "../engine-host.js";
import { MemoryStore, safeKey, type KeyValueStore } from "../../persistence/store.js";
import { IpcLanBridge, type LanIpc } from "./ipc-lan.js";
import { splashStage } from "../../ui/splash.js";

// The code has loaded and runs: the startup screen moves on from "Starting…".
splashStage("Loading the interface");

interface DesktopBridge {
  localAi?: LocalAiBridge;
  loadSettings(): Promise<unknown>;
  saveSettings(s: unknown): Promise<void>;
  customContent(): Promise<Record<string, string>>;
  writeCustom(path: string, text: string, base64?: boolean): Promise<void>;
  removeCustom(path: string): Promise<void>;
  mkdirCustom(path: string): Promise<void>;
  revealContent(builtin: boolean, path: string): void;
  kvGet(key: string): Promise<string | null>;
  kvSet(key: string, value: string): Promise<void>;
  kvRemove(key: string): Promise<void>;
  kvList(prefix: string): Promise<string[]>;
  exit(): void;
}
type DesktopLan = Partial<LanIpc>;
const desktop = (globalThis as { modularChess?: DesktopBridge }).modularChess;

const KEY = "modular-chess.settings";
const CUSTOM_KEY = "modular-chess.custom-content";
let customFs: PersistedFileSystem | null = null;
const platform: PlatformServices = {
  name: desktop ? "desktop" : "web",
  async loadSettings() {
    if (desktop) return desktop.loadSettings();
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? "null");
    } catch {
      return null;
    }
  },
  async saveSettings(s: Settings) {
    if (desktop) return desktop.saveSettings(s);
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      /* storage unavailable: settings last for this session */
    }
  },
  async contentSources() {
    const sources: ContentSource[] = [{ fs: new ReadOnlyFileSystem(new MemoryFileSystem("builtin", builtin)), builtin: true }];
    let custom: Record<string, string> = {};
    if (desktop) custom = await desktop.customContent();
    else {
      try {
        custom = JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? "{}") as Record<string, string>;
      } catch {
        custom = {};
      }
    }
    const fs: PersistedFileSystem = new PersistedFileSystem("custom", custom, desktop
      ? { write: (p, t) => desktop.writeCustom(p, t, isBinary(p)), remove: (p) => desktop.removeCustom(p), mkdir: (p) => desktop.mkdirCustom(p) }
      : {
          write: () => saveBrowserContent(fs),
          remove: () => saveBrowserContent(fs),
        });
    customFs = fs;
    sources.push({ fs, builtin: false });
    return sources;
  },
  customContent: () => customFs,
  refreshCustomContent: async () => {
    if (desktop) return desktop.customContent();
    try {
      return JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? "{}") as Record<string, string>;
    } catch {
      return {};
    }
  },
  ...(desktop ? { revealFile: (builtin: boolean, path: string) => desktop.revealContent(builtin, path) } : {}),
  async documentation() {
    return docs;
  },
  uciTransport: workerUciTransport,
  uciSupport: (binary) => (binary === "fairy-stockfish" && typeof SharedArrayBuffer === "undefined" ? "Fairy-Stockfish needs a cross-origin-isolated page (SharedArrayBuffer), which this browser session does not provide." : null),
  genericEngine: (id, def) => new RemoteGenericEngine(id, def, new Worker(new URL("./engine-worker.ts", import.meta.url), { type: "module" }) as unknown as Port & { terminate(): void }),
  storage: desktop ? { get: (k) => desktop.kvGet(k), set: (k, v) => desktop.kvSet(k, v), remove: (k) => desktop.kvRemove(k), list: (p) => desktop.kvList(p) } : browserStore(),
  ...(desktop ? { exit: () => desktop.exit() } : {}),
  ...(desktop?.localAi ? { localAi: desktop.localAi } : {}),
  ...((desktop as DesktopLan | undefined)?.lanListen ? { lan: new IpcLanBridge(desktop as unknown as LanIpc) } : {}),
};

/** Browser storage for saved games and profiles: IndexedDB (localStorage holds too little). */
function browserStore(): KeyValueStore {
  const fallback = new MemoryStore();
  const db = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open("modular-chess", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  const tx = async <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> => {
    const d = await db;
    if (!d) return undefined;
    return new Promise((resolve, reject) => {
      const r = f(d.transaction("kv", mode).objectStore("kv"));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  };
  return {
    async get(k) {
      if (!(await db)) return fallback.get(k);
      return ((await tx("readonly", (s) => s.get(safeKey(k)))) as string | undefined) ?? null;
    },
    async set(k, v) {
      if (!(await db)) return fallback.set(k, v);
      await tx("readwrite", (s) => s.put(v, safeKey(k)));
    },
    async remove(k) {
      if (!(await db)) return fallback.remove(k);
      await tx("readwrite", (s) => s.delete(safeKey(k)));
    },
    async list(prefix) {
      if (!(await db)) return fallback.list(prefix);
      return (((await tx("readonly", (s) => s.getAllKeys())) ?? []) as string[]).filter((k) => String(k).startsWith(prefix)).map(String);
    },
  };
}

/** Binary files are held as base64 text in memory; the desktop writes them as bytes. */
const isBinary = (p: string) => /\.(png|jpe?g|gif|webp|wav|ogg|mp3)$/i.test(p);

function saveBrowserContent(fs: PersistedFileSystem): void {
  try {
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(fs.snapshotFiles()));
  } catch {
    /* storage full or unavailable: changes last for this session */
  }
}

/**
 * Static hosting without custom headers (GitHub Pages): a service worker adds the cross-origin
 * isolation headers, then the page reloads once under its control. Desktop and local development
 * already have them.
 */
const render = () => createRoot(document.getElementById("root")!).render(<App platform={platform} />);

function isolate(): boolean {
  if (typeof window === "undefined" || window.crossOriginIsolated || !window.isSecureContext || !("serviceWorker" in navigator)) return false;
  if ((location.protocol !== "https:" && location.hostname !== "127.0.0.1") || sessionStorage.getItem("coi-reloaded")) return false;
  void navigator.serviceWorker.register(new URL("coi-sw.js", location.href).href).then((reg) => {
    const reload = () => {
      sessionStorage.setItem("coi-reloaded", "1");
      location.reload();
    };
    if (navigator.serviceWorker.controller) reload();
    else (reg.installing ?? reg.waiting ?? reg.active)?.addEventListener("statechange", (e) => (e.target as ServiceWorker).state === "activated" && reload());
  }).catch(render); // no service worker: run without the multi-threaded engine
  return true;
}

if (!isolate()) render();
