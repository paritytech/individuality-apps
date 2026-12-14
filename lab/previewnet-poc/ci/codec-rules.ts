// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Why an Android bot sent no video, read from Chrome's WebRTC lines in the game's device log (codec-check.mts), pure so
// that it is tested apart.
//
// Paseo game 428 (14 December 2026): both Android bots failed the play step with "reached the post-game screen without
// any UI tile vote"; the page said "You're connected, but no video is coming through" and, before the game, "Switch to
// mobile data". The network was not the cause. The emulator's WebView offers H264 but cannot encode it (its encoder
// does not start: "Failed to initialize VideoEncodeAccelerator"), and Jollity puts H264 first in its offer with VP8
// after it (videoCodecPreferences, apps/jollity-app/lib/webrtc/mesh.ts). In game 427, three hours before, the encoder
// failed a few times and fell back to VP8, and the bots played. In 428 the links agreed on H264 alone, so the fallback
// had nothing to switch to ("Encoder failed but no fallback codec is available", some 6000 to 7500 times a bot), and no
// frame was ever encoded. A phone with an H264 encoder (the iOS simulator in the same game) was not touched by it.

/** How often each of Chrome's codec lines came in a device log. */
export interface CodecSignals {
  /** The H264 encoder did not start: "Failed to initialize VideoEncodeAccelerator". */
  encoderDidNotStart: number;
  /** "Encoder failed, failing encoder format: Codec name: H264". */
  h264Failed: number;
  /** "Encoder failed but no fallback codec is available": a link whose only codec was the one that failed. */
  noFallback: number;
  /** "Too many frames backed up in the decoder": frames that came in and were dropped before they were decoded. */
  decoderBackedUp: number;
}

const SIGNALS: Readonly<Record<keyof CodecSignals, string>> = {
  encoderDidNotStart: 'Failed to initialize VideoEncodeAccelerator',
  h264Failed: 'failing encoder format: Codec name: H264',
  noFallback: 'Encoder failed but no fallback codec is available',
  decoderBackedUp: 'Too many frames backed up in the decoder',
};

/** The counts of each codec line in a device log. */
export function codecSignals(log: string): CodecSignals {
  const counts: CodecSignals = { encoderDidNotStart: 0, h264Failed: 0, noFallback: 0, decoderBackedUp: 0 };
  const keys = Object.keys(SIGNALS) as Array<keyof CodecSignals>;
  for (const line of log.split('\n')) {
    for (const key of keys) if (line.includes(SIGNALS[key])) counts[key]++;
  }
  return counts;
}

/** Did the game lab's play step fail? Its line in the lab's log: "  ✗ And Pat plays the game and votes for …". */
export function playStepFailed(labLog: string): boolean {
  return /^\s*✗ .*\bplays the game\b/m.test(labLog);
}

// ── the codecs each link agreed on, read from the page (codec-watch.mts) ─────────────────────────────────────────────
//
// In game 428 that the links agreed on H264 alone was inferred from Chrome's "no fallback codec" line. Since then the
// Android bot reads it during the game ("log codecs", 14 December 2026): the page's own RTCPeerConnections, found over
// the WebView's DevTools with Runtime.queryObjects (the app is not changed and keeps no hook for it), and for each one
// the video codecs of both descriptions, the codecs its sender and receiver were given, and what getStats says is
// encoded and decoded. Only codec names, states and counts leave the page: never the descriptions themselves (they
// hold network addresses, ICE credentials and certificate fingerprints), nor a player's id. A link is named by a short
// hash of its two ICE username fragments, so the same link can be followed from one read to the next.

/**
 * The function the watcher runs on the page, with `this` the array of RTCPeerConnections that queryObjects found. It
 * is sent as source, so it is written here as text: the TS runner would wrap named functions in a helper the page
 * lacks. It changes nothing on the page; getStats is the heaviest thing it calls, as the app itself does every few
 * seconds.
 */
export const READ_LINKS = String.raw`async function () {
  var subtype = function (mime) { var name = String(mime || '').split('/')[1]; return name ? name.trim() : null; };
  var names = function (codecs) {
    var out = [];
    (codecs || []).forEach(function (codec) { var name = subtype(codec && codec.mimeType); if (name && out.indexOf(name) < 0) out.push(name); });
    return out;
  };
  var sections = function (sdp) {
    if (typeof sdp !== 'string' || !sdp) return null;
    return sdp.split(/\r?\n(?=m=)/).filter(function (part) { return /^m=video /.test(part); }).map(function (part) {
      var codecs = [], found, rtpmap = /^a=rtpmap:\d+ ([^\/\s]+)\//gm;
      while ((found = rtpmap.exec(part))) if (codecs.indexOf(found[1]) < 0) codecs.push(found[1]);
      var direction = /^a=(sendrecv|sendonly|recvonly|inactive)\s*$/m.exec(part);
      return { codecs: codecs, rejected: /^m=video 0 /.test(part), direction: direction ? direction[1] : null };
    });
  };
  var ufrag = function (sdp) { var found = /^a=ice-ufrag:(\S+)/m.exec(typeof sdp === 'string' ? sdp : ''); return found ? found[1] : ''; };
  var linkId = async function (local, remote) {
    var both = ufrag(local) + '/' + ufrag(remote);
    if (both === '/' || !(self.crypto && crypto.subtle)) return null;
    var digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(both)));
    return Array.from(digest.slice(0, 4)).map(function (byte) { return byte.toString(16).padStart(2, '0'); }).join('');
  };
  var withLimit = function (promise, ms) { return Promise.race([promise, new Promise(function (resolve) { setTimeout(function () { resolve(null); }, ms); })]); };
  var capabilities = null;
  try { capabilities = names(RTCRtpSender.getCapabilities('video').codecs); } catch (error) { capabilities = null; }
  var links = [], closed = 0;
  for (var pc of Array.from(this)) {
    if (pc.connectionState === 'closed' || pc.signalingState === 'closed') { closed++; continue; }
    try { links.push(await readLink(pc)); } catch (error) { links.push({ id: null, connection: String(pc.connectionState), error: String(error && error.message || error).slice(0, 120) }); }
  }
  return { capabilities: capabilities, closed: closed, links: links };
  async function readLink(pc) {
    var local = pc.currentLocalDescription || pc.localDescription, remote = pc.currentRemoteDescription || pc.remoteDescription;
    var link = { id: await linkId(local && local.sdp, remote && remote.sdp), connection: pc.connectionState, signaling: pc.signalingState,
      we: local ? local.type : null, localVideo: sections(local && local.sdp), remoteVideo: sections(remote && remote.sdp),
      sending: [], receiving: [], out: [], in: [] };
    pc.getTransceivers().forEach(function (transceiver) {
      if (!transceiver.receiver || !transceiver.receiver.track || transceiver.receiver.track.kind !== 'video') return;
      try { link.sending.push(names(transceiver.sender.getParameters().codecs)); } catch (error) { link.sending.push([]); }
      try { link.receiving.push(names(transceiver.receiver.getParameters().codecs)); } catch (error) { link.receiving.push([]); }
    });
    var report = await withLimit(pc.getStats().catch(function () { return null; }), 3000);
    if (report) {
      var byId = new Map();
      report.forEach(function (stat) { byId.set(stat.id, stat); });
      report.forEach(function (stat) {
        if (stat.kind !== 'video') return;
        var codec = byId.get(stat.codecId);
        if (stat.type === 'outbound-rtp') link.out.push({ codec: codec ? subtype(codec.mimeType) : null, framesEncoded: stat.framesEncoded == null ? null : stat.framesEncoded,
          encoder: stat.encoderImplementation || null, limitation: stat.qualityLimitationReason || null });
        if (stat.type === 'inbound-rtp') link.in.push({ codec: codec ? subtype(codec.mimeType) : null, framesDecoded: stat.framesDecoded == null ? null : stat.framesDecoded,
          decoder: stat.decoderImplementation || null });
      });
    }
    return link;
  }
}`;

/** One m=video section of a description, reduced to its codec names. */
export interface VideoSection { codecs: string[]; rejected: boolean; direction: string | null }
/** One RTCPeerConnection of the page, as READ_LINKS gives it. */
export interface LinkCodecs {
  id: string | null;
  connection: string;
  signaling: string;
  /** The type of our own description: 'offer' when we made the offer (then the other side's is the answer). */
  we: string | null;
  localVideo: VideoSection[] | null;
  remoteVideo: VideoSection[] | null;
  /** Per video transceiver: the codecs its sender, and its receiver, were given by the negotiation. */
  sending: string[][];
  receiving: string[][];
  out: { codec: string | null; framesEncoded: number | null; encoder: string | null; limitation: string | null }[];
  in: { codec: string | null; framesDecoded: number | null; decoder: string | null }[];
  /** Set when this connection could not be read; then only its state is there besides. */
  error?: string;
}
/** One line of codecs-game.jsonl: one read of one page, or why it could not be read. */
export interface CodecSample {
  at: string;
  /** The page's path, without its query. */
  path?: string;
  /** How long Runtime.queryObjects took (it walks the page's heap). */
  queryMs?: number;
  capabilities?: string[] | null;
  closed?: number;
  links?: LinkCodecs[];
  error?: string;
}

/** Codecs that carry no picture of their own: retransmission, redundancy, error correction. */
const NOT_MEDIA = /^(rtx|red|ulpfec|flexfec-03)$/i;
export const mediaCodecs = (codecs: readonly string[]) => codecs.filter(codec => !NOT_MEDIA.test(codec));
/** The video codecs a description offers or accepts, over its sections that are not rejected. */
function videoOf(sections: readonly VideoSection[] | null): string[] | undefined {
  if (!sections) return undefined;
  const all = sections.filter(section => !section.rejected).flatMap(section => mediaCodecs(section.codecs));
  return [...new Set(all)];
}
const onlyH264 = (codecs: readonly string[] | undefined) => !!codecs && codecs.length > 0 && codecs.every(codec => codec === 'H264');

/** What the watch saw, over all its reads: each link counted once, at its last read. */
export interface CodecWatch {
  reads: number;
  unreadable: number;
  /** The links seen with a description from the other side. */
  links: number;
  /** Links whose other side's description listed H264 as its only video codec. */
  remoteH264Only: number;
  /** Of those, the ones where we offered: the other side's answer kept H264 alone. */
  answersH264Only: number;
  /** Links whose other side's description also listed VP8. */
  remoteWithVp8: number;
  /** Links whose video sender was given H264 alone. */
  sendingH264Only: number;
  /** Links with an outbound video stream that had encoded no frame at their last read. */
  encodedNothing: number;
  /** The codecs Chrome says it can send (RTCRtpSender.getCapabilities), at the last read that had them. */
  capabilities: string[] | null;
  slowestQueryMs: number | null;
  first: string | null;
  last: string | null;
}

/** The watch's file (codecs-game.jsonl), summed up. Lines that are not JSON are counted as unreadable reads. */
export function codecWatch(jsonl: string): CodecWatch {
  const latest = new Map<string, LinkCodecs>();
  const watch: CodecWatch = { reads: 0, unreadable: 0, links: 0, remoteH264Only: 0, answersH264Only: 0, remoteWithVp8: 0, sendingH264Only: 0,
    encodedNothing: 0, capabilities: null, slowestQueryMs: null, first: null, last: null };
  let unnamed = 0;
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    let sample: CodecSample;
    try { sample = JSON.parse(line) as CodecSample; } catch { watch.unreadable++; continue; }
    watch.reads++;
    watch.first ??= sample.at ?? null;
    watch.last = sample.at ?? watch.last;
    if (sample.error || !Array.isArray(sample.links)) { watch.unreadable++; continue; }
    if (sample.capabilities) watch.capabilities = sample.capabilities;
    if (typeof sample.queryMs === 'number') watch.slowestQueryMs = Math.max(watch.slowestQueryMs ?? 0, sample.queryMs);
    // A link without a name (no description yet on either side) cannot be followed; it has nothing to count either.
    for (const link of sample.links) latest.set(link.id ?? `unnamed-${unnamed++}`, link);
  }
  for (const link of latest.values()) {
    const remote = videoOf(link.remoteVideo);
    if (remote === undefined) continue;
    watch.links++;
    if (onlyH264(remote)) { watch.remoteH264Only++; if (link.we === 'offer') watch.answersH264Only++; }
    if (remote.includes('VP8')) watch.remoteWithVp8++;
    if (link.sending.some(codecs => onlyH264(mediaCodecs(codecs)))) watch.sendingH264Only++;
    if (link.out.length > 0 && link.out.every(stream => !stream.framesEncoded)) watch.encodedNothing++;
  }
  return watch;
}

/** One line for the job's log: what the watch saw. */
export function describeWatch(watch: CodecWatch): string {
  if (watch.reads === 0) return 'the codec watch read nothing';
  return `the codec watch read the page ${watch.reads} time(s) (${watch.unreadable} unreadable) from ${watch.first} to ${watch.last}: ` +
    `${watch.links} link(s); the other side listed H264 as its only video codec on ${watch.remoteH264Only} ` +
    `(${watch.answersH264Only} of them answers to our offer), VP8 too on ${watch.remoteWithVp8}; our sender had H264 alone on ` +
    `${watch.sendingH264Only}; nothing encoded on ${watch.encodedNothing}; Chrome can send ${watch.capabilities?.join(', ') ?? 'unread'}` +
    `${watch.slowestQueryMs === null ? '' : `; slowest heap walk ${watch.slowestQueryMs} ms`}`;
}

/**
 * The red's reason when the emulator could not send video because it cannot encode H264 and its links agreed on H264
 * alone, or undefined when the log does not show that: both lines must be there, the encoder that did not start and
 * the fallback that had nothing to switch to. An encoder that did not start and then fell back (game 427) is not it.
 * With the codec watch, the agreement on H264 alone is shown, or the watch says it did not see it; without one (or
 * when it saw no link), it is inferred from the "no fallback" line, and the reason says so.
 */
export function h264WithoutFallback(signals: CodecSignals, watch?: CodecWatch): string | undefined {
  if (signals.encoderDidNotStart === 0 || signals.noFallback === 0) return undefined;
  const lines = `${signals.noFallback} encoder failure(s) with no fallback ("Encoder failed but no fallback codec is available"; ` +
    `the H264 encoder did not start ${signals.encoderDidNotStart} time(s)), and ${signals.decoderBackedUp} incoming ` +
    `frame(s) dropped in the decoder`;
  if (watch && watch.links > 0 && watch.remoteH264Only > 0)
    return `the emulator cannot encode H264 and its links agreed on H264 only, so its video had no fallback codec. Shown by ` +
      `the codec watch: on ${watch.remoteH264Only} of ${watch.links} link(s) the other side's description listed H264 as its ` +
      `only video codec (${watch.answersH264Only} of them answers to our offer), and ${watch.encodedNothing} link(s) encoded ` +
      `nothing; and by Chrome's lines: ${lines}. On those links she sent no video: a codec failure on the emulator, not ` +
      `the network (as in Paseo game 428)`;
  if (watch && watch.links > 0)
    return `the emulator's H264 encoder failed with no fallback, but the codec watch saw no link whose other side listed ` +
      `H264 alone (${watch.links} link(s), VP8 listed on ${watch.remoteWithVp8}), so it is not shown that the links agreed on ` +
      `H264 only. Chrome's lines: ${lines}`;
  return `the emulator cannot encode H264 and its links agreed on H264 only, so its video had no fallback codec: ${lines}. ` +
    `On those links she sent no video: a codec failure on the emulator, not the network (Paseo game 428). That the links ` +
    `agreed on H264 alone is inferred from the "no fallback" line: ${watch ? 'the codec watch saw no link' : 'there was no codec watch'}`;
}
