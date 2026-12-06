import assert from "node:assert/strict";
import test from "node:test";
import { registerDesktopCapture } from "./desktop-capture.mjs";

function setup(platform = "win32") {
  const origin = "http://127.0.0.1:8080";
  const host = { url: origin + "/?desktop=1" };
  const screen = { id: "screen:0:0" };
  let setMute, handle;
  registerDesktopCapture({
    platform, origin, getHostFrame: () => host,
    ipcMain: { handle: (_, fn) => { setMute = fn; } },
    session: { setDisplayMediaRequestHandler: fn => { handle = fn; } },
    desktopCapturer: { getSources: async ({ types }) => {
      assert.deepEqual(types, ["screen"]);
      return [screen];
    } },
  });
  return {
    host, setMute,
    capture: (audioRequested = true, frame = host) =>
      new Promise(resolve => handle({ audioRequested, frame }, resolve)),
  };
}

test("quiet mode captures the same desktop and mutes only the selected capture", async () => {
  const { host, setMute, capture } = setup();
  setMute({ senderFrame: host }, true);
  assert.deepEqual(await capture(), { video: { id: "screen:0:0" }, audio: "loopbackWithMute" });
  assert.equal((await capture()).audio, "loopback");
});

test("video-only and ordinary sharing never request system mute", async () => {
  const { host, setMute, capture } = setup();
  setMute({ senderFrame: host }, true);
  assert.equal("audio" in await capture(false), false);
  setMute({ senderFrame: host }, true);
  setMute({ senderFrame: host }, false);
  assert.equal((await capture()).audio, "loopback");
});

test("a different frame cannot request or consume the Windows host's mute preference", async () => {
  const { host, setMute, capture } = setup();
  const other = { url: host.url };
  assert.throws(() => setMute({ senderFrame: other }, true));
  setMute({ senderFrame: host }, true);
  assert.equal((await capture(true, other)).audio, "loopback");
  assert.equal((await capture()).audio, "loopbackWithMute");
  const mac = setup("darwin");
  assert.throws(() => mac.setMute({ senderFrame: mac.host }, true));
});
