/** Web Worker running the built-in engine (searches never block the interface). */
import { serveEngines, type Port } from "../engine-host.js";

serveEngines(self as unknown as Port);
