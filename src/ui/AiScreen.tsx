/**
 * AI pack creation (Phase 7B): 💬 create with a local model, 🧠 set up the model, ⤓ files for any
 * other AI assistant. The conversation itself lives in the AI store (ai-store.ts) and is shared with
 * the editor's AI panel. Built-in packs are never targets; nothing is written without applying a
 * reviewed proposal. Installation controls appear only where they can work (the desktop app).
 */
import { useEffect, useMemo, useState } from "react";
import { kitKnowledge, kitZip, makeKit } from "../authoring/kit.js";
import { buildKnowledge } from "../authoring/knowledge.js";
import { ACCELERATIONS, DEFAULT_LOCAL_AI, MODEL_PRESETS, type Acceleration, type LocalAiSettings } from "../authoring/models.js";
import { INSTRUCTIONS_FILE, REFERENCE_FILE, VALIDATOR_FILE } from "../authoring/reference.js";
import type { LocalAiBridge } from "../authoring/backends.js";
import type { ContentRegistry } from "../content/registry.js";
import type { ArchivedPack } from "../persistence/archive.js";
import type { Runtime } from "../runtime/bootstrap.js";
import { aiStore } from "./ai-store.js";
import { AiChat } from "./AiChat.js";
import { BackButton, ScreenHeader } from "./BackButton.js";
import { downloadBlob, downloadText } from "./download.js";
import type { EditorWorkspace } from "./editor/workspace.js";
import type { PlatformServices, Settings } from "./settings.js";

export { lineDiff } from "./AiChat.js";

export interface AiStatus {
  dir: string;
  runtime: { installed: boolean; version: string | null; acceleration: string | null };
  models: { file: string; path: string; bytes: number; external?: boolean }[];
  downloads: string[];
  hardware: { platform: string; arch: string; cpus: number; totalMemGb: number; freeMemGb: number; nvidia?: NvidiaGpu[] | null };
  engine: EngineStatus | null;
  cudaLibs?: { needed: boolean; installed: boolean; toolkit: string | null; label: string; bytes: number };
}
interface NvidiaGpu { name: string; driver: string; memTotalMb: number; memUsedMb: number; utilization: number | null }
interface EngineStatus {
  loaded: string | null;
  gpu: string | false | null;
  contextSize: number | null;
  vram?: { total: number; used?: number; free: number } | null;
  requested?: string | false | null;
  fallback?: string | null;
  devices?: string[];
  gpuLayers?: number | null;
  totalLayers?: number | null;
  placement?: "gpu" | "mixed" | "cpu" | null;
  warnings?: string[];
}
interface AccelTest { info: EngineStatus; tokens: number; seconds: number; tokensPerSecond: number; nvidia: NvidiaGpu[] | null }

const backendName = (g: string | false | null | undefined) => (g === "cuda" ? "CUDA" : g === "vulkan" ? "Vulkan" : g === "metal" ? "Metal" : g === false ? "CPU" : "—");
const placementText = (e: EngineStatus) => (e.placement === "gpu" ? "GPU" : e.placement === "mixed" ? "GPU + CPU" : "CPU");

/**
 * What really runs the model (Phase 7B fixes): the GPU the driver reports, the installed runtime,
 * the backend in use, how many layers are on the GPU, memory, any fallback to the CPU — and a test.
 */
function AccelCard({ bridge, ai, status, refresh, download, log, clearLog }: { bridge: LocalAiBridge; ai: LocalAiSettings; status: AiStatus; refresh: () => void; download?: { received: number; total: number | null; error?: string }; log: string[]; clearLog: () => void }) {
  const [test, setTest] = useState<AccelTest | null>(null);
  const [gettingLibs, setGettingLibs] = useState(false);
  const libs = status.cudaLibs;
  const libsMissing = !!libs?.needed && !libs.installed && !libs.toolkit;
  const getLibs = () => {
    if (!bridge.installCudaLibs) return;
    setGettingLibs(true);
    setError(null);
    setTest(null);
    clearLog();
    void bridge
      .installCudaLibs()
      .catch((err) => setError(String((err as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")))
      .finally(() => {
        setGettingLibs(false);
        refresh();
      });
  };
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nv = test?.nvidia ?? status.hardware.nvidia ?? null;
  const e = test?.info ?? status.engine;
  const accel = status.runtime.acceleration;
  const model = status.models.find((m) => m.file === ai.model || m.path === ai.model);
  const run = async () => {
    if (!model || !bridge.testAcceleration) return;
    setTesting(true);
    setError(null);
    try {
      setTest((await bridge.testAcceleration({ modelPath: model.path, gpuLayers: ai.gpuLayers, ...(ai.threads ? { threads: ai.threads } : {}), contextSize: ai.contextSize })) as AccelTest);
    } catch (err) {
      setError(String((err as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    } finally {
      setTesting(false);
      refresh();
    }
  };
  const hints: string[] = [];
  if (nv?.length && accel && accel !== "cuda" && accel !== "vulkan") hints.push(`An NVIDIA GPU is present but the runtime was installed for ${accel.toUpperCase()}: remove the runtime and install it with CUDA to use the GPU.`);
  if (!nv?.length && accel === "cuda" && status.hardware.platform !== "darwin") hints.push("The runtime is installed for CUDA, but no NVIDIA driver answered (nvidia-smi). Without it the model runs on the CPU.");
  if (ai.gpuLayers === 0) hints.push("GPU layers is set to “None (CPU)” below: the GPU is not used.");
  return (
    <section className="ai-card" data-testid="ai-accel">
      <h4>
        🎮 Acceleration
        {e?.loaded && <span className={`ai-badge ${e.placement === "cpu" ? "" : "ok"}`} data-testid="ai-placement" data-placement={e.placement ?? ""}>running on {placementText(e)}</span>}
      </h4>
      <div className="ai-accel-grid tiny">
        <span className="muted">GPU</span>
        <span data-testid="ai-gpu-detected">{nv?.length ? nv.map((g) => `${g.name} · ${(g.memUsedMb / 1024).toFixed(1)}/${(g.memTotalMb / 1024).toFixed(1)} GB in use${g.utilization !== null ? ` · ${g.utilization}% busy` : ""} · driver ${g.driver}`).join("; ") : status.hardware.platform === "darwin" ? "Apple GPU (Metal) on Apple silicon" : "No NVIDIA GPU detected"}</span>
        <span className="muted">Runtime</span>
        <span>{accel ? `installed for ${accel.toUpperCase()}` : "not installed"}</span>
        {libs?.needed && (
          <>
            <span className="muted">CUDA libraries</span>
            <span data-testid="ai-cuda-libs" data-state={libs.installed ? "installed" : libs.toolkit ? "toolkit" : "missing"}>
              {libs.installed ? `${libs.label} — installed` : libs.toolkit ? `from the CUDA Toolkit (${libs.toolkit})` : "missing — the CUDA backend cannot start without them"}
            </span>
          </>
        )}
        <span className="muted">In use</span>
        <span data-testid="ai-backend-active">
          {e?.loaded
            ? `${backendName(e.gpu)}${e.devices?.length ? ` (${e.devices.join(", ")})` : ""} · ${e.gpuLayers ?? 0}/${e.totalLayers ?? "?"} layers on the GPU${e.vram?.total ? ` · GPU memory ${gb(e.vram.used ?? e.vram.total - e.vram.free)} of ${gb(e.vram.total)}` : ""}`
            : "no model loaded yet"}
        </span>
      </div>
      {e?.fallback && <div className="ai-warn small" role="alert" data-testid="ai-gpu-fallback">⚠ Running on the CPU: {e.fallback}</div>}
      {libsMissing && (
        <div className="ai-row" data-testid="ai-cuda-libs-get">
          <button className="btn-primary btn-sm" disabled={gettingLibs || !bridge.installCudaLibs} onClick={getLibs} data-testid="ai-cuda-libs-install" title="NVIDIA's cuBLAS libraries, from NVIDIA's own package on PyPI (free; checked by SHA-256). Only the libraries are kept.">
            {gettingLibs ? "Getting CUDA libraries…" : `⤓ Get NVIDIA CUDA libraries (${Math.round(libs!.bytes / 2 ** 20)} MB)`}
          </button>
          {gettingLibs && download && (
            <>
              <progress max={download.total ?? 1} value={download.total ? download.received : undefined} />
              <span className="tiny muted">{gb(download.received)}{download.total ? ` / ${gb(download.total)}` : ""}</span>
              <button className="icon-btn" title="Cancel (the partial download is kept to resume)" onClick={() => void bridge.cancelDownload("cuda-libs")}>■</button>
            </>
          )}
          <span className="tiny muted">Needed for CUDA; NVIDIA's licence applies.</span>
        </div>
      )}
      {gettingLibs && log.length > 0 && <InstallLog lines={log} />}
      {hints.map((h) => <div key={h} className="ai-warn small">ⓘ {h}</div>)}
      <div className="ai-row">
        <button className="btn-secondary btn-sm" disabled={!model || testing || !bridge.testAcceleration} onClick={() => void run()} title={model ? "Loads the model as configured, writes a short answer and shows where it ran and how fast" : "Choose a model first"} data-testid="ai-accel-test">
          {testing ? "Testing…" : "⚡ Test acceleration"}
        </button>
        {test && <span className="small" data-testid="ai-accel-result">{test.tokensPerSecond} tokens/s on {placementText(test.info)} ({test.tokens} tokens in {test.seconds} s)</span>}
        {error && <span className="error small">{error}</span>}
      </div>
    </section>
  );
}

const gb = (b: number) => `${(b / 1e9).toFixed(1)} GB`;
export const aiSettingsOf = (settings: Settings, desktop: boolean): LocalAiSettings => ({ ...DEFAULT_LOCAL_AI, ...((settings as unknown as { localAi?: Partial<LocalAiSettings> }).localAi ?? {}), ...(desktop ? {} : { backend: "server" as const }) });

/** Whether a model is configured (and, for the built-in runtime, installed and downloaded). */
export function useAiReady(bridge: LocalAiBridge | null, ai: LocalAiSettings): { ready: boolean; label: string; status: AiStatus | null; refresh: () => void } {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const refresh = () => void (bridge ? bridge.status().then((s) => setStatus(s as AiStatus)).catch(() => setStatus(null)) : undefined);
  useEffect(refresh, [bridge]); // eslint-disable-line react-hooks/exhaustive-deps
  if (ai.backend === "server") return { ready: !!ai.serverUrl && !!ai.serverModel, label: `${ai.serverModel || "?"} · local server`, status, refresh };
  const m = status?.models.find((x) => x.file === ai.model || x.path === ai.model);
  const name = MODEL_PRESETS.find((p) => p.file === m?.file)?.name.replace(/ \(Q4_K_M\)| Instruct/g, "") ?? m?.file;
  return { ready: !!status?.runtime.installed && !!m, label: m ? `${name} · on this computer` : !status?.runtime.installed ? "runtime not installed" : "no model chosen", status, refresh };
}

type Tab = "create" | "model" | "kit";

export function AiScreen({ runtime, registry, workspace, platform, settings, onSettings, onBack, onOpenEditor, onPlay, initialTab }: {
  runtime: Runtime;
  registry: ContentRegistry;
  workspace: EditorWorkspace;
  platform: PlatformServices & { localAi?: LocalAiBridge };
  settings: Settings;
  onSettings: (patch: Partial<Settings>) => void;
  onBack: () => void;
  onRegistry?: (r: ContentRegistry) => void;
  onOpenEditor: (packId: string, file: string) => void;
  onPlay: (gamemode: string) => void;
  initialTab?: Tab;
}) {
  const bridge = platform.localAi ?? null;
  const ai = aiSettingsOf(settings, !!bridge);
  const setAi = (p: Partial<LocalAiSettings>) => onSettings({ localAi: { ...ai, ...p } } as never);
  const ready = useAiReady(bridge, ai);
  const [tab, setTab] = useState<Tab>(initialTab ?? "create");
  const tabs: [Tab, string, string][] = [["create", "💬", "Create"], ["model", "🧠", "Model"], ["kit", "⤓", "Other AIs"]];
  return (
    <div className="ai-screen" data-testid="ai-screen">
      <ScreenHeader back={<BackButton onClick={onBack} testId="ai-back" />} title="✨ AI pack creation">
        <div className="seg" role="tablist">
          {tabs.map(([id, icon, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)} data-testid={`ai-tab-${id}`}>
              <span aria-hidden>{icon}</span> {label}
            </button>
          ))}
        </div>
      </ScreenHeader>
      <div className="ai-body">
        <div hidden={tab !== "create"}>
          <CreateTab registry={registry} ready={ready.ready} modelLabel={ready.label} onSetup={() => setTab("model")} onOpenEditor={onOpenEditor} onPlay={onPlay} />
        </div>
        <div hidden={tab !== "model"}>
          <AiSetup bridge={bridge} ai={ai} setAi={setAi} status={ready.status} refresh={ready.refresh} />
        </div>
        {tab === "kit" && <AiKitPanel runtime={runtime} registry={registry} workspace={workspace} />}
      </div>
    </div>
  );
}

function CreateTab({ registry, ready, modelLabel, onSetup, onOpenEditor, onPlay }: { registry: ContentRegistry; ready: boolean; modelLabel: string; onSetup: () => void; onOpenEditor: (packId: string, file: string) => void; onPlay: (g: string) => void }) {
  const custom = [...registry.packs.values()].filter((p) => !p.builtin && p.status !== "error");
  // Opens on the last conversation (or the one chosen from the global AI indicator).
  const focus = aiStore.focus ? aiStore.conversation(aiStore.focus) : null;
  const [target, setTarget] = useState<string>(() => (focus && registry.packs.has(focus.packId) && custom.some((p) => p.id === focus.packId) ? focus.packId : ""));
  const [newId, setNewId] = useState(() => (focus && !registry.packs.has(focus.packId) ? focus.packId : "my_variant"));
  const [newName, setNewName] = useState(() => (focus && !registry.packs.has(focus.packId) ? focus.name : "My variant"));
  const packId = target || newId;
  const idOk = /^[a-z][a-z0-9_]*$/.test(packId) && (target !== "" || !registry.packs.has(packId));
  return (
    <div className="ai-create" data-testid="ai-creator">
      <div className="ai-bar">
        <label className="ai-field" title="The pack the AI works on (never a built-in pack)">
          <span aria-hidden>📦</span>
          <select value={target} onChange={(e) => setTarget(e.target.value)} data-testid="ai-target">
            <option value="">＋ New pack</option>
            {custom.map((p) => <option key={p.id} value={p.id}>{p.manifest?.name ?? p.id}</option>)}
          </select>
        </label>
        {!target && (
          <>
            <input className="ai-id" value={newId} onChange={(e) => setNewId(e.target.value.toLowerCase())} aria-label="Pack id" title="Pack id: lower-case letters, digits and _" data-testid="ai-new-id" />
            <input value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="Pack name" />
          </>
        )}
        <button className={`ai-model-chip${ready ? "" : " warn"}`} onClick={onSetup} title="Model settings" data-testid="ai-model-chip">🧠 {modelLabel}</button>
      </div>
      {!idOk && <div className="error tiny">{registry.packs.has(packId) ? `“${packId}” exists — choose it in the list to change it.` : "Pack ids: lower-case letters, digits and _."}</div>}
      <AiChat
        packId={packId}
        name={target ? String(registry.packs.get(target)?.manifest?.name ?? target) : newName}
        isNew={!target}
        origin="ai"
        ready={ready && idOk}
        notReady={!ready ? <button className="link small" onClick={onSetup}>Set up a model to start →</button> : null}
        onOpenFile={(f) => onOpenEditor(packId, f)}
        onPlay={onPlay}
      />
    </div>
  );
}

/** Model setup: built-in runtime + models (desktop only), or a local server; advanced settings folded away. */
export function AiSetup({ bridge, ai, setAi, status, refresh }: { bridge: LocalAiBridge | null; ai: LocalAiSettings; setAi: (p: Partial<LocalAiSettings>) => void; status: AiStatus | null; refresh: () => void }) {
  const [log, setLog] = useState<string[]>([]);
  const [installing, setInstalling] = useState(false);
  const [downloads, setDownloads] = useState<Record<string, { received: number; total: number | null; error?: string }>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!bridge) return;
    bridge.onEvent((e) => {
      const ev = e as { kind: string; id?: string; line?: string; received?: number; total?: number | null; error?: string; done?: boolean };
      if (ev.kind === "install" && (ev.line || ev.error || ev.done)) setLog((l) => [...l.slice(-60), ev.line ?? (ev.error ? `✗ ${ev.error}` : "✓ Installed")]);
      if (ev.kind === "download" && ev.id) setDownloads((d) => ({ ...d, [ev.id!]: { received: ev.received ?? 0, total: ev.total ?? null, ...(ev.error ? { error: ev.error } : {}) } }));
      if ((ev.kind === "download" && (ev.done || ev.error)) || (ev.kind === "install" && (ev.done || ev.error)) || ev.kind === "worker") refresh();
    });
  }, [bridge]); // eslint-disable-line react-hooks/exhaustive-deps
  const hw = status?.hardware;
  const backend = bridge ? ai.backend : "server";
  return (
    <div className="ai-setup" data-testid="ai-setup">
      <div className="seg small" role="radiogroup" aria-label="Where the model runs">
        <button role="radio" aria-checked={backend === "builtin"} className={backend === "builtin" ? "on" : ""} disabled={!bridge} title={bridge ? "Runs inside the desktop app" : "Needs the desktop app"} onClick={() => setAi({ backend: "builtin" })} data-testid="ai-backend-builtin">💻 This app</button>
        <button role="radio" aria-checked={backend === "server"} className={backend === "server" ? "on" : ""} onClick={() => setAi({ backend: "server" })} data-testid="ai-backend-server">🔌 Local server</button>
      </div>

      {backend === "builtin" && bridge && (
        <>
          {hw && <div className="ai-hw tiny muted" data-testid="ai-hardware">💻 {hw.cpus} CPU threads · {hw.totalMemGb} GB RAM ({hw.freeMemGb} free){hw.nvidia?.length ? ` · ${hw.nvidia[0]!.name} ${(hw.nvidia[0]!.memTotalMb / 1024).toFixed(0)} GB` : ""}{status?.engine?.loaded ? ` · running on ${placementText(status.engine)}` : ""}</div>}
          <section className="ai-card">
            <h4>⚙ Runtime {status?.runtime.installed && <span className="ai-badge ok">node-llama-cpp {status.runtime.version}{status.runtime.acceleration ? ` · ${status.runtime.acceleration}` : ""}</span>}</h4>
            {!status?.runtime.installed ? (
              <div className="ai-row">
                {ACCELERATIONS.filter((a) => !hw || a.platforms.includes(hw.platform)).map((a) => (
                  <button key={a.id} className="btn-secondary btn-sm" disabled={installing} title={`${a.detail} About ${a.approxMb} MB.`} data-testid={`ai-install-${a.id}`} onClick={() => { setInstalling(true); setLog([]); void bridge.installRuntime(a.id as Acceleration).catch((e) => setError((e as Error).message)).finally(() => { setInstalling(false); refresh(); }); }}>
                    ⤓ {a.label.split(" (")[0]} <span className="muted tiny">~{a.approxMb} MB</span>
                  </button>
                ))}
                {installing && <button className="icon-btn danger" title="Cancel" onClick={() => void bridge.cancelInstall()}>■</button>}
              </div>
            ) : (
              <div className="ai-row tiny muted">Installed in {status.dir} <button className="link tiny" onClick={() => void bridge.removeRuntime().then(refresh)}>remove</button></div>
            )}
            {log.length > 0 && <InstallLog lines={log} />}
          </section>
          {status?.runtime.installed && <AccelCard bridge={bridge} ai={ai} status={status} refresh={refresh} {...(downloads["cuda-libs"] ? { download: downloads["cuda-libs"] } : {})} log={log} clearLog={() => setLog([])} />}
          <section className="ai-card">
            <h4>🧠 Model</h4>
            <div className="ai-models">
              {MODEL_PRESETS.map((m) => {
                const have = status?.models.find((x) => x.file === m.file);
                const dl = downloads[m.id];
                const busy = status?.downloads.includes(m.id);
                const short = m.name.replace(/ \(Q4_K_M\)| Instruct/g, "");
                const tight = hw && hw.totalMemGb < m.minRamGb;
                return (
                  <div key={m.id} className={`ai-model${ai.model === m.file ? " on" : ""}`} data-testid={`ai-model-${m.id}`}>
                    <div className="ai-model-name">{short}{m.recommended && <span className="ai-badge ok">recommended</span>}</div>
                    <div className="ai-model-specs tiny" title={`${m.quality}\n${m.speed}\nLicence: ${m.license}`}>
                      <span>⤓ {gb(m.bytes)}</span><span className={tight ? "warn" : ""}>▦ {m.minRamGb}–{m.recommendedRamGb} GB RAM</span><span>🎮 {m.gpuVramGb} GB GPU</span><span className="muted">ⓘ</span>
                    </div>
                    <div className="ai-model-act">
                      {have ? (
                        <>
                          <button className={ai.model === m.file ? "btn-primary btn-sm" : "btn-secondary btn-sm"} onClick={() => setAi({ model: m.file })} data-testid={`ai-use-${m.id}`}>{ai.model === m.file ? "✓ In use" : "Use"}</button>
                          <button className="icon-btn" title="Delete the file" onClick={() => void bridge.deleteModel(have.path).then(refresh)}>🗑</button>
                        </>
                      ) : busy ? (
                        <>
                          <progress max={dl?.total ?? m.bytes} value={dl?.received ?? 0} title={dl ? `${gb(dl.received)}${dl.total ? ` / ${gb(dl.total)}` : ""}` : "starting…"} />
                          <button className="icon-btn danger" title="Cancel (keeps the part downloaded)" onClick={() => void bridge.cancelDownload(m.id)}>■</button>
                        </>
                      ) : (
                        <button className="btn-secondary btn-sm" onClick={() => void bridge.downloadModel({ id: m.id, url: m.url, file: m.file }).then(() => setAi({ model: m.file })).catch(() => undefined).finally(refresh)} data-testid={`ai-download-${m.id}`}>⤓ {dl?.error ? "Resume" : "Download"}</button>
                      )}
                    </div>
                    {dl?.error && <div className="error tiny">{dl.error}</div>}
                  </div>
                );
              })}
              {status?.models.filter((x) => !MODEL_PRESETS.some((m) => m.file === x.file)).map((x) => (
                <div key={x.path} className={`ai-model${ai.model === x.path || ai.model === x.file ? " on" : ""}`} role="row" aria-label={x.file}>
                  <div className="ai-model-name">{x.file}</div>
                  <div className="ai-model-specs tiny"><span>⤓ {gb(x.bytes)}</span><span className="muted">{x.external ? "your file" : "downloaded"}</span></div>
                  <div className="ai-model-act">
                    <button className={ai.model === x.path ? "btn-primary btn-sm" : "btn-secondary btn-sm"} onClick={() => setAi({ model: x.path })}>{ai.model === x.path ? "✓ In use" : "Use"}</button>
                    <button className="icon-btn" title="Remove" onClick={() => void bridge.deleteModel(x.path).then(refresh)}>🗑</button>
                  </div>
                </div>
              ))}
            </div>
            <button className="btn-ghost btn-sm" onClick={() => void bridge.addModel().then((p) => p && setAi({ model: p })).finally(refresh)}>＋ .gguf file…</button>
          </section>
          <details className="ai-card">
            <summary>🎛 Resources</summary>
            <div className="ai-grid small">
              <label>GPU layers <select value={String(ai.gpuLayers)} onChange={(e) => setAi({ gpuLayers: e.target.value === "auto" || e.target.value === "max" ? e.target.value : Number(e.target.value) })}><option value="auto">Auto</option><option value="max">All</option><option value="0">None (CPU)</option><option value="16">16</option><option value="24">24</option></select></label>
              <label>CPU threads <input type="number" min={0} max={hw?.cpus ?? 64} value={ai.threads} onChange={(e) => setAi({ threads: Math.max(0, Number(e.target.value)) })} title="0 = automatic; fewer keeps the computer responsive" /></label>
              <label>Context (tokens) <select value={ai.contextSize} onChange={(e) => setAi({ contextSize: Number(e.target.value) })}>{[4096, 8192, 16384, 32768].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
              {status?.engine?.loaded && <button className="btn-ghost btn-sm" onClick={() => void bridge.unload().then(refresh)}>⏏ Unload model</button>}
            </div>
          </details>
        </>
      )}

      {backend === "server" && (
        <section className="ai-card">
          <h4>🔌 Local AI server</h4>
          <div className="ai-grid small">
            <label>URL <input value={ai.serverUrl} onChange={(e) => setAi({ serverUrl: e.target.value })} data-testid="ai-server-url" /></label>
            <label>Model <input value={ai.serverModel} onChange={(e) => setAi({ serverModel: e.target.value })} placeholder="qwen2.5-coder:7b" data-testid="ai-server-model" /></label>
          </div>
          <details className="tiny muted"><summary>How</summary>Ollama: <code>ollama pull qwen2.5-coder:7b</code> → <code>http://localhost:11434/v1</code> (from this web page also start Ollama with <code>OLLAMA_ORIGINS</code> set to this site). LM Studio: <code>http://localhost:1234/v1</code>. Only servers on this computer (localhost) are reachable; no account or paid service.</details>
        </section>
      )}

      <details className="ai-card">
        <summary>✍ Generation</summary>
        <div className="ai-grid small">
          <label>Answer length <select value={ai.maxTokens} onChange={(e) => setAi({ maxTokens: Number(e.target.value) })}>{[2048, 4096, 8192].map((n) => <option key={n} value={n}>{n} tokens</option>)}</select></label>
          <label>Fix attempts <input type="number" min={1} max={8} value={ai.attempts} onChange={(e) => setAi({ attempts: Math.min(8, Math.max(1, Number(e.target.value))) })} /></label>
          <label className="check"><input type="checkbox" checked={ai.plan} onChange={(e) => setAi({ plan: e.target.checked })} /> Plan first</label>
        </div>
      </details>

      {!bridge && (
        <details className="ai-card" open>
          <summary>🌐 In the browser</summary>
          <ul className="small ai-notes">
            <li>✓ Chat, review, apply and undo — with a model served on this computer (above).</li>
            <li>✓ Files for other AIs (⤓ tab), and importing their packs.</li>
            <li>✗ Built-in models, runtime and GPU installs: desktop app only. In-browser (WebGPU) inference is not included.</li>
          </ul>
        </details>
      )}
      <p className="muted tiny ai-honest" title="Every proposal is checked by the app's own validator and its gamemodes are played briefly; only valid proposals can be applied. Valid means the rules load and run — try the game to see they do what you meant.">ⓘ Local models make mistakes; every proposal is validated before it can be applied.</p>
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

/** The install log, with known harmless notices explained (not hidden). */
function InstallLog({ lines }: { lines: string[] }) {
  return (
    <pre className="ai-log tiny">
      {lines.slice(-10).map((l, i) => (
        <div key={i}>
          {l}
          {/@tinyhttp\/content-disposition.*deprecated|deprecated @tinyhttp\/content-disposition/.test(l) && <span className="muted"> ← harmless: inside node-llama-cpp's own downloader (ipull), which the app does not use; no maintained replacement upstream yet.</span>}
        </div>
      ))}
    </pre>
  );
}

/** Downloads for external AI assistants, generated now from this app (always current). */
export function AiKitPanel({ runtime, registry, workspace }: { runtime: Runtime; registry: ContentRegistry; workspace: EditorWorkspace }) {
  const custom = [...registry.packs.values()].filter((p) => !p.builtin && p.status === "loaded");
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const k = useMemo(() => buildKnowledge(runtime.registries, registry, { packs: (_id, b) => b }), [runtime, registry]);
  const make = async () => {
    const packs: ArchivedPack[] = [];
    for (const id of chosen) packs.push({ id, files: await workspace.exportPack(id) });
    const validator = ((await import("virtual:ai-validator")) as { default: string }).default;
    return makeKit(chosen.length ? kitKnowledge(runtime.registries, registry, { customPacks: packs }) : k, validator, { customPacks: packs });
  };
  const run = (f: (kit: Record<string, string>) => void) => async () => {
    setBusy(true);
    setMsg(null);
    try {
      f(await make());
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ai-kit" data-testid="ai-kit">
      <div className="ai-kit-files">
        <button className="ai-kit-file" disabled={busy} onClick={run((kit) => downloadText(REFERENCE_FILE, kit[REFERENCE_FILE]!, "text/markdown"))} data-testid="ai-kit-reference" title="Everything packs can do in this version, generated from the app">
          <span className="big">📘</span><b>Reference</b><span className="tiny muted">{k.kinds.length} kinds · {k.operators.length} operators · {k.events.length} events</span>
        </button>
        <button className="ai-kit-file" disabled={busy} onClick={run((kit) => downloadText(VALIDATOR_FILE, kit[VALIDATOR_FILE]!, "text/javascript"))} data-testid="ai-kit-validator" title="The app's own checks; node mc-validate.mjs pack.json --strict">
          <span className="big">✅</span><b>Validator</b><span className="tiny muted">Node.js 20+</span>
        </button>
        <button className="ai-kit-file" disabled={busy} onClick={run((kit) => downloadText(INSTRUCTIONS_FILE, kit[INSTRUCTIONS_FILE]!, "text/markdown"))} title="The workflow and a prompt to start with">
          <span className="big">📝</span><b>Instructions</b><span className="tiny muted">prompt + checklist</span>
        </button>
      </div>
      <div className="ai-row">
        <button className="btn-primary" disabled={busy} data-testid="ai-kit-zip" onClick={run((kit) => downloadBlob("modular-chess-ai-kit.zip", kitZip(kit) as BlobPart, "application/zip"))}>⤓ Download all (.zip)</button>
        <span className="tiny muted" title="Download again after updating the app or your packs">fingerprint {k.fingerprint}</span>
      </div>
      {custom.length > 0 && (
        <details className="ai-card">
          <summary className="small">📦 Include my packs {chosen.length ? `(${chosen.length})` : ""}</summary>
          <div className="ai-kit-custom">
            {custom.map((p) => <label key={p.id} className="small"><input type="checkbox" checked={chosen.includes(p.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))} data-testid={`ai-kit-include-${p.id}`} /> {p.manifest?.name ?? p.id}</label>)}
          </div>
        </details>
      )}
      <p className="tiny muted">Give the files and your idea to any AI. It must run <code>node {VALIDATOR_FILE} pack.json --strict</code> and fix everything until it prints VALID; then import the pack under Content packs → Import pack.</p>
      {msg && <p className="error small">{msg}</p>}
    </section>
  );
}
