// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// What the emulator's Chrome says it can send and receive for video, read from Jollity's page in the app's WebView
// through its DevTools socket (RTCRtpSender/RTCRtpReceiver.getCapabilities). Jollity puts H.264 first in its codec
// preferences when an H.264 profile is in both lists (videoCodecPreferences, apps/jollity-app/lib/webrtc/mesh.ts), and
// in Paseo game 447 (20 Dec 2026) every link that started with H.264 stayed dark: the emulator's H.264 encoder does not
// start (#283) and its decoder (the emulator's goldfish decoder, qemu.hwcodec.avcdec=2) shows no frame. This writes
// both lists to <out> and says which codec Jollity's preferences lead with on this phone. Reads only, exits 0.
//
//   node --import tsx lab/previewnet-poc/ci/codec-caps.mts <http://127.0.0.1:port> <product> <out.json>

import { writeFileSync } from 'node:fs';

const [base, product, out] = process.argv.slice(2);
if (!base || !product || !out) { console.error('usage: codec-caps.mts <devtools base> <product> <out.json>'); process.exit(2); }

const expression = `(() => {
  const list = (caps) => (caps?.codecs ?? []).map((c) => c.mimeType + (c.sdpFmtpLine ? ' ' + c.sdpFmtpLine : ''));
  return JSON.stringify({ receive: list(RTCRtpReceiver.getCapabilities('video')), send: list(RTCRtpSender.getCapabilities('video')) });
})()`;

function evaluate(url: string): Promise<{ receive: string[]; send: string[] }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => { socket.close(); reject(new Error('no answer within 10 s')); }, 10_000);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    socket.onerror = () => { clearTimeout(timer); reject(new Error('the DevTools socket failed')); };
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: { result?: { value?: string } } };
      if (message.id !== 1) return;
      clearTimeout(timer); socket.close();
      const value = message.result?.result?.value;
      if (typeof value === 'string') resolve(JSON.parse(value)); else reject(new Error(`no value: ${JSON.stringify(message).slice(0, 200)}`));
    };
  });
}

try {
  const pages = await (await fetch(`${base}/json/list`, { signal: AbortSignal.timeout(5_000) })).json() as { type?: string; url?: string; webSocketDebuggerUrl?: string }[];
  const page = pages.find((p) => p.type === 'page' && (p.url ?? '').startsWith(`https://${product}/`) && p.webSocketDebuggerUrl);
  if (!page?.webSocketDebuggerUrl) throw new Error(`no page of ${product} among ${pages.length} WebView target(s)`);
  const caps = await evaluate(page.webSocketDebuggerUrl);
  const h264 = (list: string[]) => list.filter((c) => /^video\/h264\b/i.test(c)).map((c) => c.replace(/^video\/H264 ?/i, ''));
  const both = h264(caps.receive).filter((c) => h264(caps.send).includes(c));
  const leads = both.length ? 'H.264' : (caps.receive.find((c) => !/^video\/(rtx|red|ulpfec)\b/i.test(c)) ?? 'nothing').split(' ')[0];
  writeFileSync(out, JSON.stringify({ ...caps, h264InBoth: both, jollityLeadsWith: leads }, null, 2));
  console.log(`codec caps: receive ${caps.receive.length} (H.264 ${h264(caps.receive).length}), send ${caps.send.length} (H.264 ${h264(caps.send).length}), H.264 in both ${both.length}: Jollity's preferences lead with ${leads}`);
} catch (error) {
  console.log(`codec caps: unread (${error instanceof Error ? error.message : String(error)})`);
}
