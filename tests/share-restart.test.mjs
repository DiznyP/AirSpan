import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright-core";

const appUrl = "http://127.0.0.1";
const builtApp = new URL("../web-dist/", import.meta.url);

function installReceiverFixture() {
  const device = { id: "fixture", name: "Test TV", addresses: [], paired: true };
  const offline = { status: "offline", connected: false, paired: true, deviceId: device.id };
  const fixture = window.receiver = {
    connections: 0, retired: 0, captures: 0, audibleFrames: 0, videoFrames: 0,
    audioAvailable: true, failConnect: false,
  };

  window.airspanDesktop = {
    getAirPlayDevices: async () => [device],
    getAirPlayState: async () => ({ ...offline, deviceId: null }),
    onAirPlayState(listener) {
      fixture.notify = listener;
      return () => {};
    },
    async connectAirPlayDevice() {
      if (fixture.failConnect) {
        fixture.notify(offline);
        throw new Error("Receiver unavailable");
      }
      fixture.connections++;
      fixture.audibleFrames = 0;
      fixture.videoFrames = 0;
      fixture.notify({ ...offline, status: "connected", name: device.name, connected: true });
      return {
        ok: true, requiresPin: false, name: device.name,
        videoTarget: { width: 320, height: 240, maxFPS: 30, audioAvailable: fixture.audioAvailable },
      };
    },
    async setMuteForNextCapture(enabled) { fixture.muteLocal = enabled; },
    sendAirPlayAudioFrame({ data }) {
      if (fixture.connections > fixture.retired && data.some(byte => byte !== 0)) {
        fixture.audibleFrames++;
      }
    },
    sendAirPlayVideoCodec() {},
    sendAirPlayVideoFrame() { fixture.videoFrames++; },
  };

  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor() { super({ iceServers: [] }); }
  };
  navigator.mediaDevices.getDisplayMedia = async () => {
    fixture.captures++;
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const ctx = canvas.getContext("2d");
    const draw = setInterval(() => ctx.fillRect(0, 0, 320, 240), 40);
    const stream = canvas.captureStream(25);
    const context = new AudioContext();
    const tone = context.createOscillator();
    const output = context.createMediaStreamDestination();
    tone.connect(output);
    tone.start();
    await context.resume();
    stream.addTrack(output.stream.getAudioTracks()[0]);
    fixture.stream = stream;
    fixture.releaseSource = async () => {
      clearInterval(draw);
      tone.stop();
      await context.close();
    };
    return stream;
  };
}

test("three desktop shares negotiate independent AirPlay audio before muting the PC", async t => {
  const browser = await chromium.launch({
    channel: "chrome",
    args: ["--autoplay-policy=no-user-gesture-required", "--disable-background-networking"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== appUrl) return route.abort();
    if (url.pathname.startsWith("/airspan/")) {
      return route.fulfill({ json: { candidates: [] } });
    }
    const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const types = { html: "text/html", js: "text/javascript", css: "text/css" };
    const body = await readFile(new URL(file, builtApp));
    return route.fulfill({ body, contentType: types[file.split(".").pop()] });
  });
  await page.addInitScript(installReceiverFixture);
  await page.goto(appUrl);
  await page.getByRole("button", { name: /Test TV/ }).first().click();
  await page.getByRole("checkbox", { name: "Mute this PC" }).check();
  const start = page.getByRole("button", { name: "Share screen", exact: true });
  const stop = page.getByRole("button", { name: "Stop sharing" });

  for (let share = 1; share <= 3; share++) {
    await start.click();
    await stop.waitFor();
    assert.equal(await page.evaluate(() => receiver.connections), share);
    await page.waitForFunction(() => receiver.audibleFrames > 0 && receiver.videoFrames > 0);
    assert.equal(await page.evaluate(() => receiver.muteLocal), true);
    await stop.click();
    await page.waitForFunction(() => receiver.stream.getTracks().every(t => t.readyState === "ended"));
    await page.evaluate(async () => {
      // The TV can discard the audio transport while still reporting a connection.
      receiver.retired = receiver.connections;
      await receiver.releaseSource();
    });
  }

  await page.evaluate(() => { receiver.audioAvailable = false; });
  await start.click();
  await page.getByRole("alert").filter({ hasText: "audio channel" }).waitFor();
  await page.evaluate(() => { receiver.failConnect = true; });
  await start.click();
  await page.getByRole("alert").filter({ hasText: "new AirPlay session" }).waitFor();
  assert.equal(await page.evaluate(() => receiver.captures), 3);
});
