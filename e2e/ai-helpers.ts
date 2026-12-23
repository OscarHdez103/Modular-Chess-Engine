/** Shared helpers for the AI end-to-end tests: a scripted OpenAI-compatible model server. */
import { createServer, type Server } from "node:http";
import type { Page } from "@playwright/test";

/** An OpenAI-compatible server answering like a model would (plan, then a valid pack). */
export async function fakeModelServer(o: { delayMs?: number } = {}): Promise<{ server: Server; url: string; requests: string[] }> {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "content-type");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    if (req.method === "OPTIONS") return void res.end();
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = JSON.parse(body) as { messages: { role: string; content: string }[] };
      requests.push(j.messages.at(-1)!.content);
      const planning = j.messages[0]!.content.startsWith("You plan");
      const wyvern = /WYVERN/.test(j.messages.at(-1)!.content) && !planning;
      const question = /QUESTION/.test(j.messages.at(-1)!.content) && !planning && !wyvern;
      const broken = /BROKEN/.test(j.messages.at(-1)!.content) && !planning;
      const answer = broken
        ? { summary: "A piece with an unknown movement", files: { "pieces/blob.json": { name: "Blob", symbol: "B", materialValue: 3, movementRules: [{ id: "x", type: "teleportish", destination: { empty: true } }] } } }
        : question ? { answer: "It jumps like a knight." } : wyvern
        ? { summary: "Adds a Wyvern and renames the gamemode", files: { "pieces/wyvern.json": { name: "Wyvern", symbol: "W", materialValue: 5, movementRules: [{ id: "jump", type: "leap", vectors: [[2, 2]], symmetry: "rotate4", destination: { empty: true, enemy: true }, capture: "destination" }] }, "gamemodes/dragon_chess.json": { name: "Wyvern chess", extends: "standard:gamemode/classic" } } }
        : planning
        ? { kinds: ["piece", "gamemode"], primitives: ["leap"], reuse: ["standard:gamemode/classic"] }
        : { summary: "Adds a Dragon and Dragon chess", files: { "pieces/dragon.json": { name: "Dragon", symbol: "D", materialValue: 8, movementRules: [{ id: "jump", type: "leap", vectors: [[1, 2]], symmetry: "rotate8", destination: { empty: true, enemy: true }, capture: "destination" }] }, "gamemodes/dragon_chess.json": { name: "Dragon chess", extends: "standard:gamemode/classic" } } };
      const reply = () => {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const text = JSON.stringify(answer);
        for (let i = 0; i < text.length; i += 40) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 40) } }] })}\n\n`);
        res.end("data: [DONE]\n\n");
      };
      if (o.delayMs && !planning) setTimeout(reply, o.delayMs);
      else reply();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, requests };
}

/** Points the AI at a local OpenAI-compatible server (Model tab), then returns to Create. */
export async function aiServer(page: Page, url: string) {
  await page.getByTestId("ai-tab-model").click();
  await page.getByTestId("ai-server-url").fill(url);
  await page.getByTestId("ai-server-model").fill("qwen2.5-coder:7b");
  await page.getByTestId("ai-tab-create").click();
}

