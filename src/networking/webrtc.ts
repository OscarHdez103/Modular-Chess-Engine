/**
 * Direct connections between players with WebRTC data channels and *manual* signalling: the
 * host's invitation code carries its connection offer, the guest's reply code carries the answer.
 * Players exchange the codes however they like (chat, e-mail, QR); no signalling server exists.
 *
 * Connectivity (honest limits): without a relay, two devices connect when at least one can reach
 * the other — same network, most home routers, VPN overlays the players already use (their
 * addresses are offered as candidates). Strict firewalls, symmetric NAT and carrier-grade NAT
 * (common on mobile data) can prevent it. Users may add their own STUN/TURN servers in Settings;
 * none is built in or used silently.
 */
import { strFromU8, strToU8, unzlibSync, zlibSync } from "fflate";
import type { Transport } from "./transport.js";

const FRAME = 16 * 1024;

export interface IceServerSetting {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/** Wraps an open RTCDataChannel; long messages are split into frames (channels limit sizes). */
export class DataChannelTransport implements Transport {
  private msgFns: ((t: string) => void)[] = [];
  private closeFns: ((r: string) => void)[] = [];
  private partial = "";
  private closed = false;

  constructor(
    private readonly ch: RTCDataChannel,
    private readonly pc: RTCPeerConnection,
  ) {
    ch.onmessage = (e) => {
      const d = String(e.data);
      this.partial += d.slice(1);
      if (d[0] === "e") {
        const text = this.partial;
        this.partial = "";
        for (const f of this.msgFns) f(text);
      }
      if (this.partial.length > 64 * 1024 * 1024) this.close("message too large");
    };
    ch.onclose = () => this.close("connection closed");
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected" || pc.connectionState === "closed") this.close("connection lost");
    };
  }
  get open(): boolean {
    return !this.closed && this.ch.readyState === "open";
  }
  send(text: string): void {
    if (!this.open) throw new Error("connection closed");
    for (let i = 0; i < text.length || i === 0; i += FRAME) this.ch.send((i + FRAME >= text.length ? "e" : "c") + text.slice(i, i + FRAME));
  }
  onMessage(fn: (t: string) => void): void {
    this.msgFns.push(fn);
  }
  onClose(fn: (r: string) => void): void {
    this.closeFns.push(fn);
  }
  close(reason = "closed"): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.ch.close();
      this.pc.close();
    } catch {
      /* already closed */
    }
    for (const f of this.closeFns) f(reason);
  }
}

function encode(prefix: string, v: unknown): string {
  const u8 = zlibSync(strToU8(JSON.stringify(v)), { level: 9 });
  let s = "";
  for (const b of u8) s += String.fromCharCode(b);
  return `${prefix}${btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}
function decode<T>(prefix: string, code: string): T {
  const c = code.trim().replace(/\s+/g, "");
  if (!c.startsWith(prefix)) throw new Error(prefix === "MCI1." ? "This is not an invitation code" : "This is not a reply code");
  const b = atob(c.slice(prefix.length).replace(/-/g, "+").replace(/_/g, "/"));
  const u8 = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u8[i] = b.charCodeAt(i);
  const raw = unzlibSync(u8);
  if (raw.length > 64 * 1024) throw new Error("code too long");
  return JSON.parse(strFromU8(raw)) as T;
}

/** Waits until the connection candidates are gathered (or a few seconds passed). */
function gathered(pc: RTCPeerConnection, ms = 4000): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    pc.addEventListener("icegatheringstatechange", () => {
      if (pc.iceGatheringState === "complete") {
        clearTimeout(t);
        resolve();
      }
    });
  });
}

export interface Invitation {
  /** The code to give to one guest. */
  code: string;
  /** Completes the connection with the guest's reply code; resolves when the channel is open. */
  accept(reply: string): Promise<Transport>;
  cancel(): void;
}

export function webrtcAvailable(): boolean {
  return typeof globalThis.RTCPeerConnection === "function";
}

/** Host: an invitation for one guest (each guest gets their own). */
export async function createInvitation(info: { secret: string; lobby: string; host: string }, iceServers: IceServerSetting[] = []): Promise<Invitation> {
  const pc = new RTCPeerConnection({ iceServers });
  const ch = pc.createDataChannel("modular-chess", { ordered: true });
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  const code = encode("MCI1.", { sdp: pc.localDescription!.sdp, secret: info.secret, lobby: info.lobby, host: info.host });
  return {
    code,
    async accept(reply: string) {
      const r = decode<{ sdp: string }>("MCA1.", reply);
      await pc.setRemoteDescription({ type: "answer", sdp: r.sdp });
      await opened(ch, pc);
      return new DataChannelTransport(ch, pc);
    },
    cancel: () => pc.close(),
  };
}

/** Reads an invitation code without connecting (lobby name, host name). */
export function readInvitation(code: string): { secret: string; lobby: string; host: string } {
  const v = decode<{ secret: string; lobby: string; host: string; sdp: string }>("MCI1.", code);
  return { secret: String(v.secret), lobby: String(v.lobby).slice(0, 80), host: String(v.host).slice(0, 40) };
}

/** Guest: answers an invitation; give `reply` to the host, then await `transport`. */
export async function answerInvitation(code: string, iceServers: IceServerSetting[] = []): Promise<{ reply: string; secret: string; lobby: string; host: string; transport: Promise<Transport> }> {
  const inv = decode<{ sdp: string; secret: string; lobby: string; host: string }>("MCI1.", code);
  const pc = new RTCPeerConnection({ iceServers });
  const channel = new Promise<RTCDataChannel>((resolve) => (pc.ondatachannel = (e) => resolve(e.channel)));
  await pc.setRemoteDescription({ type: "offer", sdp: inv.sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered(pc);
  const reply = encode("MCA1.", { sdp: pc.localDescription!.sdp });
  const transport = channel.then(async (ch) => {
    await opened(ch, pc);
    return new DataChannelTransport(ch, pc) as Transport;
  });
  return { reply, secret: String(inv.secret), lobby: String(inv.lobby), host: String(inv.host), transport };
}

function opened(ch: RTCDataChannel, pc: RTCPeerConnection, ms = 30000): Promise<void> {
  if (ch.readyState === "open") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Could not connect: the devices could not reach each other (see the connection help).")), ms);
    ch.onopen = () => {
      clearTimeout(t);
      resolve();
    };
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "failed") {
        clearTimeout(t);
        reject(new Error("Could not connect: the devices could not reach each other (see the connection help)."));
      }
    });
  });
}

/** Connection helpers from the settings text: "stun:host:port" or "turn:host:port user password" per line. */
export function parseIceServers(text: string): IceServerSetting[] {
  return text
    .split(/\n/)
    .map((l) => l.trim())
    .filter((l) => /^(stun|turns?):/.test(l))
    .map((l) => {
      const [urls, username, credential] = l.split(/\s+/);
      return { urls: urls!, ...(username ? { username } : {}), ...(credential ? { credential } : {}) };
    });
}

/** Offering side of a peer connection (signalling done by the caller, e.g. through a relay). */
export async function rtcOffer(iceServers: IceServerSetting[] = []): Promise<{ sdp: string; complete(answerSdp: string, timeoutMs?: number): Promise<Transport>; cancel(): void }> {
  const pc = new RTCPeerConnection({ iceServers });
  const ch = pc.createDataChannel("modular-chess", { ordered: true });
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  return {
    sdp: pc.localDescription!.sdp,
    async complete(answerSdp: string, timeoutMs = 20000) {
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      await opened(ch, pc, timeoutMs);
      return new DataChannelTransport(ch, pc);
    },
    cancel: () => pc.close(),
  };
}

/** Answering side: the answer to send back, and the connection once open. */
export async function rtcAnswer(offerSdp: string, iceServers: IceServerSetting[] = [], timeoutMs = 20000): Promise<{ sdp: string; transport: Promise<Transport> }> {
  const pc = new RTCPeerConnection({ iceServers });
  const channel = new Promise<RTCDataChannel>((resolve) => (pc.ondatachannel = (e) => resolve(e.channel)));
  await pc.setRemoteDescription({ type: "offer", sdp: offerSdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered(pc);
  const transport = channel.then(async (ch) => {
    await opened(ch, pc, timeoutMs);
    return new DataChannelTransport(ch, pc) as Transport;
  });
  transport.catch(() => pc.close());
  return { sdp: pc.localDescription!.sdp, transport };
}
