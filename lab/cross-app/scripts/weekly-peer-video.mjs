// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

// Exercise the repository's Chromium test camera in both directions on loopback.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { chromium } from 'playwright';
const server = createServer((_req, res) => { res.setHeader('Content-Type','text/html'); res.end('<video autoplay muted playsinline></video>'); });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const start = performance.now();
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const pages = await Promise.all([0, 1].map(async () => {
    const page = await browser.newPage({ permissions: ['camera'] });
    await page.goto(origin);
    await page.evaluate(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      const pc = new RTCPeerConnection({ iceServers: [] });
      window.pc = pc;
      pc.ontrack = ({ streams }) => { document.querySelector('video').srcObject = streams[0]; };
      pc.addTrack(stream.getVideoTracks()[0], stream);
    });
    return page;
  }));
  async function description(source, kind) {
    await source.evaluate(async kind => {
      const pc = window.pc;
      await pc.setLocalDescription(kind === 'offer' ? await pc.createOffer() : await pc.createAnswer());
    }, kind);
    await source.waitForFunction(() => window.pc.iceGatheringState === 'complete', undefined, { timeout: 10000 });
    return source.evaluate(() => window.pc.localDescription.toJSON());
  }
  const [a, b] = pages;
  await b.evaluate(sdp => window.pc.setRemoteDescription(sdp), await description(a, 'offer'));
  await a.evaluate(sdp => window.pc.setRemoteDescription(sdp), await description(b, 'answer'));
  const observed = await Promise.all(pages.map(async page => {
    const until = performance.now() + 20_000;
    while (performance.now() < until) {
      const pair = await page.evaluate(async () => {
        const video = document.querySelector('video');
        if (!video.videoWidth || video.readyState < 2) return null;
        const stats = [...(await window.pc.getStats()).values()];
        const tx = stats.find(row => row.type === 'outbound-rtp' && row.kind === 'video' && row.framesEncoded > 0);
        const rx = stats.find(row => row.type === 'inbound-rtp' && row.kind === 'video' && row.framesDecoded > 0);
        return tx && rx ? { local: tx.ssrc, remote: rx.ssrc } : null;
      });
      if (pair) return pair;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('No decoded remote frame within 20 seconds');
  }));
  assert.ok(observed.every(row => Number.isInteger(row.local) && Number.isInteger(row.remote)));
  assert.notEqual(observed[0].local, observed[1].local);
  assert.equal(observed[0].local, observed[1].remote);
  assert.equal(observed[1].local, observed[0].remote);
  console.log('Reciprocal test-camera frames PASS', ((performance.now() - start) / 1000).toFixed(2), 's');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
