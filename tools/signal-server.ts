/**
 * Optional signalling relay for Modular Chess lobbies (see src/platform/relay.ts and
 * docs/guides/multiplayer.md). Run it on any machine both players can reach:
 *
 *   npm run relay            # port 47617
 *   PORT=8080 npm run relay
 *
 * Players enter its address (ws://host:port, or wss:// behind a TLS proxy) in Settings → Friends.
 */
import { createRelay } from "../src/platform/relay.js";

const port = Number(process.env.PORT ?? 47617);
const server = createRelay({ log: (l) => console.log(new Date().toISOString(), l) });
server.listen(port, () => console.log(`Modular Chess signalling relay on ws://0.0.0.0:${port} (signalling only; games run peer-to-peer)`));
