# Making packs with AI

Modular Chess offers two ways to have an AI write content packs for you. Neither needs an
account, a subscription or a paid service, and both use the same knowledge and the same checks:
the reference and the validator are generated from the app itself (its schemas, primitives,
conditions, operators, bindings, events and installed packs), so they always describe the version
you are running.

Open them from **Content packs → ✨ AI pack creation** (tabs **💬 Create**, **🧠 Model**,
**⤓ Other AIs**), or from the content editor's **✨ AI** button (see §1b).

## 1. Create here with a local AI

A model runs on your own computer (or in a local AI server you run) and writes the pack:

1. **Choose the model** (🧠 Model tab; the chip at the top of Create shows the one in use).
   * *Built-in* (desktop app): install the runtime once (open-source
     [node-llama-cpp](https://github.com/withcatai/node-llama-cpp), llama.cpp inside) — pick
     **Vulkan** (any recent GPU on Windows/Linux), **CUDA** (NVIDIA, largest download), **Metal**
     (Apple Silicon) or **CPU only**. It is installed with npm into your user data folder, not into
     the project. Then download a model (resumable; cancel keeps the partial file) or use any
     `.gguf` file you already have.
   * *Local server*: [Ollama](https://ollama.com) (`ollama pull qwen2.5-coder:7b`, URL
     `http://localhost:11434/v1`), LM Studio (`http://localhost:1234/v1`) or a llama.cpp server.
     This also works in the browser version (Ollama needs the page's origin in `OLLAMA_ORIGINS`).
   Resources and generation settings are folded away under the model; you rarely need them.
2. **Choose the pack** (📦): a new pack (id and name) or one of your custom packs. Built-in packs are
   never changed; the AI can extend and reference them.
3. **Describe what you want** and press **Create**. The AI plans which parts of the reference it
   needs, writes the files, the app fixes simple mistakes itself (ids, folders, dependencies, the
   manifest), validates the pack with its real checks — including starting every gamemode and
   playing a few random moves — and, when something is wrong, shows the model the exact errors and
   lets it try again (up to the number of attempts you set). You see the progress (👁 shows the text
being written) and can cancel (■). A question ("how does the dragon move?") gets an answer instead
of a change.
4. **Review**: each proposal lists its files (+ new, ✎ changed, − removed) with a diff, the
   problems, warnings and automatic fixes. Untick files to apply only some of them (the rest is
   validated again first). A proposal with errors can still be taken over: **✎ Apply anyway, fix
   in the editor** writes it as it is (marked *with errors*; **↶** takes it back) and **✎ Fix in
   the editor** opens the first file with an error. **⤓** downloads a proposal with errors as a
   JSON bundle that the editor's **⤒** import reads.
5. **Apply, reject or undo**; **refine** by writing another message (“make the dragon unable to
   capture queens”). After applying: **Open in the editor** or **▶ Play**. If the pack was changed
   elsewhere (e.g. in the editor) since the AI read it, applying is refused so nothing is
   overwritten. **↶** undoes the last applied change, **⟲** starts the conversation over.

For common tasks the model is shown a complete worked recipe first (for example *add a time
control to an existing gamemode*: a clock plus a gamemode extension that adds it, instead of a new
gamemode), because small local models follow templates far better than field lists.

**Leaving the screen does not stop the AI.** Requests keep running while you play, edit or browse;
a small chip in the bottom-left corner shows what is running or which result is waiting, and
takes you back to it. Nothing is sent twice and no result is lost while the app is open.

### 1b. The AI panel in the content editor

**✨ AI** in the editor's toolbar opens a panel beside the editor (drag its edge to resize, ✕ or
✨ AI again to hide it — the conversation and any running request stay). It works on the pack of the open file (or the
one you choose) and continues the same conversation as the AI screen:

* **📄 file chip** — the open file, with your unsaved changes, is sent with your message (click to
  leave it out);
* **＠** — attach definitions (built-in ones too, read-only), files or folders of the pack;
* ask questions about what is selected, or describe a change; review the proposal per file, apply,
  undo; **✎ Open** opens a changed file, **▶** tests a gamemode, **✔** validates (Problems panel).

Changes are written into the pack; open tabs show the new text. Undo also restores unsaved text the
change replaced.

**Hiding the panel never stops the AI.** The panel remembers its pack and conversation; after
you send a request it stays on that pack even if you open files of another pack. The built-in
model answers one request at a time: a second one (another pack) is refused until the first ends
or is cancelled. Packs hidden in the editor are not offered in the panel's pack list (they still
load and the AI's validation still knows them).

### Website or desktop app?

| | Website | Desktop app |
|---|---|---|
| Chat, review, apply, undo, editor AI panel | ✓ with a local AI server on your computer (Ollama, LM Studio) | ✓ |
| Built-in runtime, model downloads, GPU acceleration | — | ✓ |
| Files for other AIs, validator download, importing their packs | ✓ | ✓ |

The website cannot install programs or run llama.cpp; it can talk to a server running on *your*
computer at `localhost` (browsers allow that; Ollama must list the site in `OLLAMA_ORIGINS`).
Running models inside the browser with WebGPU is technically possible but not included: useful
models are 2–9 GB downloads into the browser cache (often evicted), need WebGPU and a lot of GPU
memory, and are impractical on phones and many laptops. The app never shows controls that cannot
work where you are.

### Is the GPU really used?

The 🧠 Model tab's **🎮 Acceleration** card shows what really happens, not just the setting:

* **GPU** — the NVIDIA GPU your driver reports (name, memory in use, load, driver version);
* **Runtime** — the acceleration the runtime was installed for (CPU, Vulkan, CUDA);
* **In use** — the backend actually running the model, how many of its layers are on the GPU, and
  GPU memory; the badge says *running on GPU*, *GPU + CPU* (only some layers fit) or *CPU*;
* a warning when the GPU backend could not start and the model runs on the CPU, with the reason
  (also shown on requests that ran on the CPU for that reason);
* **⚡ Test acceleration** — loads the model as configured, writes a short answer and reports the
  speed (tokens per second) and where it ran.

Requirements for CUDA: an NVIDIA GPU, an NVIDIA driver for CUDA 13 (version 580 or newer), and
NVIDIA's **CUDA libraries** (cuBLAS). The runtime's CUDA binaries do not include cuBLAS — they expect
it from a CUDA Toolkit — so without it "CUDA could not start" and the model runs on the CPU. The
Acceleration card shows a **CUDA libraries** line; when they are missing, **⤓ Get NVIDIA CUDA
libraries** downloads them (about 365 MB on Windows, 385 MB on Linux) from NVIDIA's own packages on
PyPI, checks them (SHA-256) and keeps only the libraries, inside the app's AI folder. Installing the
runtime for CUDA does this too. A CUDA Toolkit already on the computer is used instead. Then press
**⚡ Test acceleration**: the badge should say *running on GPU*.

If the card says no NVIDIA GPU was detected, update or install the driver; if the runtime was
installed for the CPU, remove it and install it with CUDA. "GPU layers: None" keeps everything on
the CPU.

### Models and hardware

| Model (Q4_K_M) | Download | Memory | Speed (one pack, roughly) | Quality |
|---|---|---|---|---|
| Qwen2.5-Coder 3B Instruct | 1.9 GB | 4 GB RAM (8 recommended), 3 GB GPU memory for full speed | GPU 15–40 s · CPU 1–3 min | New pieces and variants of existing gamemodes; unreliable for new mechanics |
| **Qwen2.5-Coder 7B Instruct** (recommended) | 4.7 GB | 8 GB RAM (16 recommended), 6 GB GPU memory | GPU 30–90 s · CPU 3–8 min | Pieces, gamemodes, rulesets, simple triggers; complex mechanics often need a fix attempt or a refinement |
| Qwen2.5-Coder 14B Instruct | 9.0 GB | 16 GB RAM (32 recommended), 12 GB GPU memory | GPU 1–2 min · CPU 10–20 min | Best of the three |

Any other GGUF chat model can be used (instruction-tuned coding models do best). **Resources**:
GPU layers (automatic = as many as fit), CPU threads (fewer keeps the computer responsive),
context size (16 384 tokens recommended; more costs memory). **Generation**: answer length,
automatic fix attempts, and the planning step. The model runs in its own process: the app stays
responsive, and if the model runs out of memory only that process stops. **Unload** frees its memory.

Be realistic: small local models are far from the large cloud assistants. The validator
guarantees that what you apply loads and runs; it cannot know whether the rules do what you meant
— play the game to check.

## 2. Use another AI (download files)

**Download all (.zip)** gives three files:

* `modular-chess-pack-reference.md` — everything packs can do: kinds and fields, every primitive
  (movement, rules, actions, effect modifiers, regions, placement), conditions, expression
  operators, the bindings of each context, object facts, events, all built-in (and chosen custom)
  definitions and real examples;
* `mc-validate.mjs` — the app's own validator in one file. Run `node mc-validate.mjs my-pack/ --strict`
  (Node.js 20 or newer; also `.zip`, `.mcpack` or a JSON bundle; `--json` for a machine-readable
  report). It prints every problem with its file and JSON pointer, then **VALID** or **INVALID**;
* `AI-INSTRUCTIONS.md` — the workflow and a prompt to start with.

The instructions require the AI to **run the validator with `--strict`, fix everything it reports
and run it again until it prints VALID with no warnings** before handing a pack over. Strict mode
also fails on warnings such as a definition in the wrong folder (`abilitys/` instead of
`abilities/`, a piece in `gamemodes/`, files in the pack root); subfolders inside the right folder
are fine.

Tick custom packs to include them: the reference lists them and the validator contains them, so
packs that depend on them validate too. Give the files and your description to the AI; if it can
run programs it validates and fixes the pack itself, otherwise run the validator and paste its
output back. Import the result with **Content packs → Import pack** (`.mcpack`, `.zip` or the JSON
bundle `{ "files": { "manifest.json": …, "pieces/x.json": … } }`).

Each file names the app version and the reference *fingerprint*: download them again after
updating the app or your packs. The project's own copy of the reference is
`docs/ai/modular-chess-pack-reference.md` (`npm run ai:kit` regenerates it and builds
`dist/ai/mc-validate.mjs`; a test fails when the copy is out of date).

## Installing CUDA: the npm warning

Installing the CUDA runtime prints `npm warn deprecated @tinyhttp/content-disposition@2.2.4`. It
comes from `ipull`, the downloader inside node-llama-cpp, which the app does not use (it downloads
models itself). No newer compatible version exists (ipull 4 and 5 still depend on it) and the
similarly named `content-disposition` package has a different interface, so forcing a replacement
would risk breaking the installer. The warning is harmless; the log marks it as such. CUDA
installation and inference were verified with it present.
