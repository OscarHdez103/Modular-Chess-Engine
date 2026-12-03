import { Runtime } from "../src/runtime/bootstrap.js";
import { defaultSources } from "../src/cli/paths.js";
const r = new Runtime({ sources: defaultSources() });
await r.content.reload();
const s = r.createSession("standard:gamemode/classic", { seed: "x" });
console.log("legal at start:", s.legalActions().length, "current:", s.currentPlayer);
for (const m of ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6", "e1g1"]) {
  const [from, to] = [m.slice(0, 2), m.slice(2, 4)];
  const res = s.submit({ from, to });
  console.log(m, res.ok ? res.san : res.error);
}
function perft(d: number): number {
  const p = s.currentPlayer!;
  const legal = s.rules.legal(p);
  if (d === 1) return legal.length;
  let n = 0;
  for (const a of legal) s.writer.simulate(() => { s.applyForSearch(a); n += perft(d - 1); });
  return n;
}
const s2 = r.createSession("standard:gamemode/classic", { seed: "y" });
const t = performance.now();
const sess = s; 
(globalThis as any).x = sess;
for (const d of [1, 2, 3]) {
  const t0 = performance.now();
  // perft on a fresh session
  const f = (dd: number): number => { const p = s2.currentPlayer!; const legal = s2.rules.legal(p); if (dd === 1) return legal.length; let n = 0; for (const a of legal) s2.writer.simulate(() => { s2.applyForSearch(a); n += f(dd - 1); }); return n; };
  console.log("perft", d, f(d), `${(performance.now() - t0).toFixed(0)}ms`);
}
