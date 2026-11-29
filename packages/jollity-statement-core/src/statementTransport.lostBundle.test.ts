// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Three phones on the real statement transport (`bundle: true`) share one store.
 * One phone's bundle is lost on the way, and that one statement carries every
 * peer's frames at once (its hello and its offer to each of the other two).
 * Each phone's heartbeat re-submits the whole bundle, so every link must still
 * get its offer and its answer. The explorer's mesh-pair model has no bundle
 * to lose; this is the real transport (individuality-apps-archive#1525).
 */
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { statementTransport } from "./statementTransport";
import { fromHex, type StatementStoreLike, type WireStatement } from "./store";
import type { SignalHandlers } from "./transport";

const dec = new TextDecoder();
type AnyFrame = Record<string, unknown>;
type Rtc = { rtc: { desc?: { type: string; sdp: string }; gen?: string } };

const PHONES = ["pa", "pb", "pc"] as const;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** One store for the room: every statement a phone submits reaches the other phones, unless `lost` says so. */
function sharedStore() {
  const listeners = new Map<
    string,
    (page: { statements: Array<{ data?: string }> }) => void
  >();
  const lost = new Set<string>(); // phones whose statements never arrive
  const dropped: string[] = [];
  const storeFor = (phone: string): StatementStoreLike => ({
    createProofAuthorized: () => Promise.resolve("fake-proof"),
    submit: async (wire: WireStatement) => {
      const frame = JSON.parse(dec.decode(fromHex(wire.data))) as AnyFrame;
      if (lost.has(phone)) {
        if (frame.t === "b") dropped.push(phone);
        return;
      }
      for (const [other, cb] of listeners)
        if (other !== phone) cb({ statements: [{ data: wire.data }] });
    },
    subscribe: (_filter, cb) => {
      listeners.set(phone, cb);
      return { unsubscribe: () => void listeners.delete(phone) };
    },
  });
  return {
    storeFor,
    lost,
    dropped,
    subscribed: (phone: string) => listeners.has(phone),
  };
}

/** the pairs, the first of each offering to the second */
const PAIRS = [
  ["pa", "pb"],
  ["pa", "pc"],
  ["pb", "pc"],
] as const;

/** three phones open on fake time, each answering the offers that reach it */
async function threePhones() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.spyOn(crypto.subtle, "digest").mockImplementation(
    async (_algorithm, data) => {
      const bytes = createHash("sha256")
        .update(Buffer.from(data as ArrayBuffer))
        .digest();
      return bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
    },
  );
  const room = sharedStore();
  const offersSeen = new Map<string, string>(); // "to<-from": the sdp of the newest offer that reached `to`
  const answersSeen = new Set<string>(); // "to<-from": an answer that reached `to`
  const transports = new Map<
    string,
    ReturnType<ReturnType<typeof statementTransport>>
  >();
  for (const me of PHONES) {
    const handlers: SignalHandlers = {
      onPeerJoined: () => {},
      onPeerLeft: () => {},
      onSignal: (from, data) => {
        const { desc, gen } = (data as Rtc).rtc;
        if (desc?.type === "offer") {
          offersSeen.set(`${me}<-${from}`, desc.sdp);
          transports.get(me)!.send(from, {
            rtc: { desc: { type: "answer", sdp: `a-${me}-${from}` }, gen },
          });
        } else if (desc?.type === "answer") answersSeen.add(`${me}<-${from}`);
      },
    };
    transports.set(
      me,
      statementTransport({
        resolveStore: async () => room.storeFor(me),
        namespace: "test.ns",
        log: () => {},
        bundle: true,
      })({
        base: "",
        room: "room3",
        id: me,
        name: me,
        handlers,
      }),
    );
  }
  for (let t = 0; t < 5 && !PHONES.every(room.subscribed); t++)
    await vi.advanceTimersByTimeAsync(100);
  expect(PHONES.every(room.subscribed)).toBe(true);
  await vi.advanceTimersByTimeAsync(300); // hellos out
  const offerAll = (tag: string) => {
    for (const [a, b] of PAIRS)
      transports
        .get(a)!
        .send(b, { rtc: { desc: { type: "offer", sdp: `${tag}-${a}-${b}` } } });
  };
  /** a pair's link is up: the answerer has the offer and the offerer has its answer */
  const up = (a: string, b: string) =>
    offersSeen.has(`${b}<-${a}`) && answersSeen.has(`${a}<-${b}`);
  return { room, transports, offersSeen, offerAll, up };
}

describe("statementTransport — a lost bundle in a room of three (#1525)", () => {
  for (const victim of PHONES) {
    it(`every link comes up after ${victim}'s bundle is lost, by the heartbeat re-submit`, async () => {
      const { room, transports, offerAll, up } = await threePhones();

      // the victim's statements are lost from the start: its hello and its offers go nowhere
      room.lost.add(victim);
      offerAll("o");
      await vi.advanceTimersByTimeAsync(2_000);

      // the fault bites, per phone: every pair with the victim is down, the pair without it is up
      expect(room.dropped.length).toBeGreaterThan(0);
      for (const [a, b] of PAIRS)
        expect(up(a, b), `${a}-${b} before`).toBe(a !== victim && b !== victim);

      // the bundle is found again: the next heartbeat's hello re-submits the whole of it
      room.lost.delete(victim);
      await vi.advanceTimersByTimeAsync(20_000);

      for (const [a, b] of PAIRS)
        expect(up(a, b), `${a}-${b} after`).toBe(true);
      for (const t of transports.values()) t.close();
    });
  }

  it("a fresh offer over the store to a linked peer survives its bundle being lost (an ICE restart)", async () => {
    const { room, transports, offerAll, up, offersSeen } = await threePhones();
    offerAll("o");
    await vi.advanceTimersByTimeAsync(2_000);
    for (const [a, b] of PAIRS) expect(up(a, b), `${a}-${b} up`).toBe(true);
    // the mesh says every link is up: the room goes quiet (rule 6)
    for (const [a, b] of PAIRS) {
      transports.get(a)!.setLinked?.(b, true);
      transports.get(b)!.setLinked?.(a, true);
    }
    await vi.advanceTimersByTimeAsync(60_000);

    // pa restarts ICE to pb over the store, and that bundle is lost
    room.lost.add("pa");
    transports
      .get("pa")!
      .send("pb", { rtc: { desc: { type: "offer", sdp: "restart-pa-pb" } } });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(room.dropped.length).toBeGreaterThan(0);
    expect(offersSeen.get("pb<-pa")).toBe("o-pa-pb");

    room.lost.delete("pa");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(offersSeen.get("pb<-pa")).toBe("restart-pa-pb");
    for (const t of transports.values()) t.close();
  });
});
