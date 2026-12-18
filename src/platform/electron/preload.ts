/** Preload bridge: the only desktop capabilities the renderer can use (context isolated). */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("modularChess", {
  loadSettings: () => ipcRenderer.invoke("settings:load"),
  saveSettings: (s: unknown) => ipcRenderer.invoke("settings:save", s),
  customContent: () => ipcRenderer.invoke("content:custom"),
  writeCustom: (rel: string, text: string, base64?: boolean) => ipcRenderer.invoke("content:write", rel, text, base64),
  removeCustom: (rel: string) => ipcRenderer.invoke("content:remove", rel),
  mkdirCustom: (rel: string) => ipcRenderer.invoke("content:mkdir", rel),
  revealContent: (builtin: boolean, rel: string) => ipcRenderer.send("content:reveal", builtin, rel),
  kvGet: (key: string) => ipcRenderer.invoke("kv:get", key),
  kvSet: (key: string, value: string) => ipcRenderer.invoke("kv:set", key, value),
  kvRemove: (key: string) => ipcRenderer.invoke("kv:remove", key),
  kvList: (prefix: string) => ipcRenderer.invoke("kv:list", prefix),
  exit: () => ipcRenderer.send("app:exit"),
  // Lobby hosting on the local network (multiplayer).
  lanListen: (id: string) => ipcRenderer.invoke("lan:listen", id),
  lanStop: (lid: string) => ipcRenderer.invoke("lan:stop", lid),
  lanSend: (conn: string, text: string) => ipcRenderer.send("lan:send", conn, text),
  lanClose: (conn: string, reason: string) => ipcRenderer.send("lan:close", conn, reason),
  lanDiscover: (id: string, ms: number) => ipcRenderer.invoke("lan:discover", id, ms),
  onLanEvent: (fn: (e: unknown) => void) => ipcRenderer.on("lan:event", (_e, ev) => fn(ev)),
  // Local AI (pack creator): runtime, models and generation run outside the renderer.
  localAi: {
    status: () => ipcRenderer.invoke("ai:status"),
    installRuntime: (accel: string) => ipcRenderer.invoke("ai:install", accel),
    cancelInstall: () => ipcRenderer.invoke("ai:install-cancel"),
    removeRuntime: () => ipcRenderer.invoke("ai:remove-runtime"),
    downloadModel: (m: { id: string; url: string; file: string }) => ipcRenderer.invoke("ai:download", m),
    cancelDownload: (id: string) => ipcRenderer.invoke("ai:download-cancel", id),
    deleteModel: (file: string) => ipcRenderer.invoke("ai:delete-model", file),
    addModel: () => ipcRenderer.invoke("ai:add-model"),
    load: (o: unknown) => ipcRenderer.invoke("ai:load", o),
    unload: () => ipcRenderer.invoke("ai:unload"),
    generate: (id: string, req: unknown) => ipcRenderer.invoke("ai:generate", id, req),
    cancel: (id: string) => ipcRenderer.invoke("ai:cancel", id),
    testAcceleration: (o: unknown) => ipcRenderer.invoke("ai:test-acceleration", o),
    installCudaLibs: () => ipcRenderer.invoke("ai:cuda-libs"),
    onEvent: (fn: (e: unknown) => void) => ipcRenderer.on("ai:event", (_e, ev) => fn(ev)),
  },
});
