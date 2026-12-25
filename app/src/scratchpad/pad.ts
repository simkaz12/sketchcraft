// Scratchpad (#686): the pad as a person uses it, alone or in a room. It holds the strokes (model.ts), turns what this
// person draws into small messages for the room and what the room sends into strokes. It knows nothing of the socket:
// the room's session gives it a `link` (who I am, how to colour a person, where to send) and hands it every message.
import { cleanPenColor, cleanWidth, DEFAULT_COLOR, DEFAULT_WIDTH, LOCAL_OWNER, newStrokeId, PadStore, strokeKey, touches, toBoard, worthKeeping, type Stroke } from "./model";
import { PadAssembler, packPad, POINTS_PER_MESSAGE, unpackPad, type PadMsg } from "./messages";

/** What leaves for the room: the room's message name and its value (the session signs the host's). */
export interface PadOut {
  prop: "stroke" | "erase" | "wipe";
  value: Record<string, unknown>;
}

export interface PadLink {
  /** this person's id in the room, and whether they are the host */
  self: string;
  host: boolean;
  /** a person's colour in the room (undefined: not here) */
  colorOf(id: string): string | undefined;
  send(m: PadOut): void;
}

/** A person may start this many strokes at once, then one every `STROKE_REFILL_MS`; messages: a burst, then one every `MSG_REFILL_MS`. */
export const STROKE_BURST = 6;
export const STROKE_REFILL_MS = 300;
export const MSG_BURST = 30;
export const MSG_REFILL_MS = 70;
/** Live points are sent at most this often (each message counts against the relay's daily quota). */
export const PAD_FLUSH_MS = 150;

class Bucket {
  private tokens: number;
  private at: number;
  constructor(private cap: number, private refill: number, now: number) {
    this.tokens = cap;
    this.at = now;
  }
  take(now: number): boolean {
    this.tokens = Math.min(this.cap, this.tokens + Math.max(0, now - this.at) / this.refill);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

interface Sending {
  id: string;
  /** points the room has, in points (not numbers) */
  sent: number;
  chunk: number;
  width: number;
  finished: boolean;
  endSent: boolean;
}

export class Scratchpad {
  readonly store = new PadStore();
  constructor(private readonly now: () => number = Date.now) {}
  private link: PadLink | null = null;
  private sending: Sending | null = null;
  private lastFlush = -Infinity;
  private strokeLimit = new Map<string, Bucket>();
  private msgLimit = new Map<string, Bucket>();
  private assembler = new PadAssembler();
  /** the chunk each person's stroke should send next: one out of order (a message lost) ends that stroke where it is */
  private next = new Map<string, { id: string; i: number }>();
  /** a guest has the host's pad (until then what comes live is kept to be put back on it) */
  private ready = true;
  private early: Stroke[] = [];
  /** what a new stroke is drawn with when there is no room */
  tool: "pen" | "eraser" = "pen";
  color: string = DEFAULT_COLOR;
  width: number = DEFAULT_WIDTH;

  /** Who this person's strokes belong to: their id in a room, else `LOCAL_OWNER`. */
  get owner(): string {
    return this.link?.self ?? LOCAL_OWNER;
  }
  get inRoom(): boolean {
    return this.link !== null;
  }
  get isHost(): boolean {
    return !!this.link?.host;
  }
  /** The colour this person's strokes have now: their room colour, or the pen colour chosen. */
  get penColor(): string {
    return (this.link && this.link.colorOf(this.link.self)) || cleanPenColor(this.color) || DEFAULT_COLOR;
  }
  /** May this person take this stroke out? Their own, the host's say-so over anyone's, or anything when there is no room. */
  canErase(s: Stroke): boolean {
    return !this.link || this.link.host || s.owner === this.link.self;
  }

  // ---- in and out of a room ----
  /** The room's session gives the pad its link. A host's own strokes come along (they are the room's start); a guest's pad is the host's, until it arrives. */
  attach(link: PadLink): void {
    this.finish();
    this.link = link;
    this.store.reown(LOCAL_OWNER, link.self);
    this.strokeLimit.clear();
    this.msgLimit.clear();
    this.early = [];
    this.ready = link.host;
    if (!link.host) this.store.replaceAll([]);
  }
  /** The room is over: what is on the pad stays, as this person's own. */
  detach(): void {
    if (!this.link) return;
    this.finish();
    this.store.reown(this.link.self, LOCAL_OWNER);
    this.link = null;
    this.ready = true;
  }
  /** Start again with nothing on it (a new model). */
  reset(): void {
    this.finish();
    this.store.replaceAll([]);
  }
  /** Put strokes on the pad as this person's (a model that kept them). */
  load(strokes: readonly Stroke[]): void {
    this.finish();
    this.store.replaceAll(strokes.map((s) => ({ ...s, owner: this.owner })));
  }

  // ---- what this person draws ----
  begin(x: number, y: number): boolean {
    this.finish();
    const [bx, by] = toBoard(x, y);
    const stroke: Stroke = { id: newStrokeId(), owner: this.owner, color: this.penColor, width: cleanWidth(this.width) ?? DEFAULT_WIDTH, pts: [bx, by] };
    if (!this.store.begin(stroke)) return false;
    this.sending = { id: stroke.id, sent: 0, chunk: 0, width: stroke.width, finished: false, endSent: false };
    this.flush(this.now(), true);
    return true;
  }
  move(x: number, y: number): void {
    const s = this.sending;
    if (!s || s.finished) return;
    const mine = this.store.strokes().find((t) => t.owner === this.owner && t.id === s.id);
    const [bx, by] = toBoard(x, y);
    if (!mine || !worthKeeping(mine.pts, bx, by)) return;
    this.store.extend(this.owner, s.id, [bx, by]);
  }
  end(): void {
    this.finish();
  }
  private finish(): void {
    const s = this.sending;
    if (!s) return;
    s.finished = true;
    this.flush(this.now(), true);
    this.store.end(this.owner, s.id);
    this.sending = null;
  }

  /** Send what has been drawn since the last send (the session calls it on its own beat). `force`: now, whatever the beat. */
  flush(now: number, force = false): void {
    const s = this.sending;
    const link = this.link;
    if (!s || !link || (!force && now - this.lastFlush < PAD_FLUSH_MS)) return;
    const mine = this.store.strokes().find((t) => t.owner === this.owner && t.id === s.id);
    if (!mine) return;
    const total = mine.pts.length / 2;
    const closing = s.finished && !s.endSent;
    if (s.sent >= total && !closing) return;
    this.lastFlush = now;
    // the points not sent yet, at most POINTS_PER_MESSAGE a message; the first says the width, the last (once finished) says it is the end
    do {
      const part = mine.pts.slice(s.sent * 2, (s.sent + POINTS_PER_MESSAGE) * 2);
      const last = s.sent + part.length / 2 >= total;
      const end = s.finished && last;
      link.send({ prop: "stroke", value: { id: s.id, i: s.chunk, p: part, ...(s.chunk === 0 ? { w: s.width } : {}), ...(end ? { end: true } : {}) } });
      s.sent += part.length / 2;
      s.chunk += 1;
      s.endSent = end;
    } while (s.sent < total);
  }

  /** Take out one stroke (the eraser's, or Undo's). Returns whether it went. */
  erase(s: Stroke): boolean {
    if (!this.canErase(s)) return false;
    if (this.link && s.owner !== this.link.self) this.link.send({ prop: "wipe", value: { ids: [strokeKey(s)] } });
    else if (this.link) this.link.send({ prop: "erase", value: { ids: [s.id] } });
    return s.owner === this.owner ? this.store.eraseOwn(s.owner, [s.id]) > 0 : this.store.wipe([strokeKey(s)]) > 0;
  }
  /** The stroke the eraser would take at this point (the newest touched that this person may take out). */
  strokeAt(x: number, y: number): Stroke | undefined {
    const [bx, by] = toBoard(x, y);
    const list = this.store.strokes();
    for (let i = list.length - 1; i >= 0; i--) if (this.canErase(list[i]) && touches(list[i], bx, by)) return list[i];
    return undefined;
  }
  /** Take back this person's last stroke. */
  undo(): boolean {
    this.finish();
    const last = this.store.lastOf(this.owner);
    return last ? this.erase(last) : false;
  }
  /** Clear: alone, everything; in a room, a guest's own strokes, and the host's everyone's. */
  clear(everyone: boolean): void {
    this.finish();
    if (!this.link) return void this.store.replaceAll([]);
    if (everyone && this.link.host) {
      this.link.send({ prop: "wipe", value: {} });
      return void this.store.replaceAll([]);
    }
    this.link.send({ prop: "erase", value: {} });
    this.store.eraseOwn(this.owner);
  }

  // ---- what the room says ----
  private allow(map: Map<string, Bucket>, from: string, cap: number, refill: number, now: number): boolean {
    let b = map.get(from);
    if (!b) map.set(from, (b = new Bucket(cap, refill, now)));
    return b.take(now);
  }
  /** A person's message (already checked by the wire). Strokes are theirs by the relay's `from`; nothing in it names an owner. */
  receive(from: string, m: PadMsg, now: number): void {
    const link = this.link;
    if (!link || from === link.self) return;
    const color = link.colorOf(from);
    if (!color) return;
    if (!this.allow(this.msgLimit, from, MSG_BURST, MSG_REFILL_MS, now)) return;
    if (m.kind === "stroke") {
      if (m.i === 0) {
        if (!this.allow(this.strokeLimit, from, STROKE_BURST, STROKE_REFILL_MS, now)) return;
        const stroke: Stroke = { id: m.id, owner: from, color, width: m.w ?? DEFAULT_WIDTH, pts: m.pts };
        if (!this.store.begin(stroke)) return;
        this.next.set(from, { id: m.id, i: 1 });
        if (!this.ready) this.early.push({ ...stroke, pts: [...stroke.pts] });
      } else {
        const want = this.next.get(from);
        if (!want || want.id !== m.id || want.i !== m.i) return void (this.next.delete(from), this.store.end(from, m.id));
        want.i += 1;
        this.store.extend(from, m.id, m.pts);
        if (!this.ready) this.early = this.early.map((s) => (s.owner === from && s.id === m.id ? { ...s, pts: [...s.pts, ...m.pts] } : s));
      }
      if (m.end) (this.next.delete(from), this.store.end(from, m.id));
    } else if (m.kind === "erase") {
      this.store.eraseOwn(from, m.ids ?? undefined);
      if (!this.ready) this.early = this.early.filter((s) => !(s.owner === from && (!m.ids || m.ids.includes(s.id))));
    }
  }
  /** The host clears (signed and checked by the session). */
  receiveWipe(ids: readonly string[] | null): void {
    this.store.wipe(ids ?? undefined);
    this.early = ids ? this.early.filter((s) => !ids.includes(strokeKey(s))) : [];
  }
  /** One piece of the host's whole pad (signed and checked by the session); the pad is replaced when the last arrives. */
  receivePad(m: Extract<PadMsg, { kind: "pad" }>): void {
    const text = this.assembler.accept(m);
    if (text === null) return;
    const strokes = unpackPad(text);
    if (!strokes) return;
    // what this person drew while the pad was on its way stays theirs: the pad may not have it yet, or only its start
    // (only for the first pad after joining: a later one is the host's word on what is left)
    const own = this.ready || !this.link ? [] : this.store.strokes().filter((s) => s.owner === this.owner).map((s) => ({ ...s, pts: [...s.pts] }));
    const mine = new Set(own.map(strokeKey));
    this.store.replaceAll(strokes.filter((s) => !mine.has(strokeKey(s))));
    // what came live meanwhile goes back on it
    for (const s of this.early) this.store.begin(s);
    for (const s of own) {
      this.store.begin(s);
      if (this.sending?.id !== s.id) this.store.end(s.owner, s.id);
    }
    this.early = [];
    this.ready = true;
  }

  // ---- the host sends a joiner the pad ----
  /** The pad in pieces for `to`, each ready to send as `pad`'s value. */
  snapshotFor(to: string): Record<string, unknown>[] {
    const sid = newStrokeId().slice(0, 8);
    const pieces = packPad(this.store.strokes());
    return pieces.map((data, i) => ({ to, sid, i, n: pieces.length, data }));
  }
}
