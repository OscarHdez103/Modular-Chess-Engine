/**
 * The connection service this build uses for joining by code over the internet (worker/; spec
 * §28). It only introduces players' apps to each other; it does not host the game. The address is
 * set in online.config.json.
 */
declare const __MC_ONLINE_SERVICE__: string | undefined;

export function onlineServiceUrl(): string {
  const configured = typeof __MC_ONLINE_SERVICE__ === "string" ? __MC_ONLINE_SERVICE__.trim() : "";
  return configured.replace(/\/+$/, "");
}
