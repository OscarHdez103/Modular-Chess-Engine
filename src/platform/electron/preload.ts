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
});
