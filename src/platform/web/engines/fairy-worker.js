/* Worker wrapper for Fairy-Stockfish (WebAssembly, pthreads): UCI lines in/out, plus {path, content} file writes (variants.ini). */
/* global Stockfish */
importScripts("stockfish.js");
let mod = null;
const queue = [];
Stockfish({ mainScriptUrlOrBlob: new URL("stockfish.js", self.location.href).href, locateFile: (f) => new URL(f, self.location.href).href }).then((m) => {
  mod = m;
  m.addMessageListener((line) => postMessage(line));
  for (const f of queue.splice(0)) f();
}, (e) => postMessage(`info string error ${e && e.message ? e.message : e}`));
onmessage = (e) => {
  const d = e.data;
  const run = () => (typeof d === "string" ? mod.postMessage(d) : mod.FS.writeFile(d.path, d.content));
  if (mod) run();
  else queue.push(run);
};
