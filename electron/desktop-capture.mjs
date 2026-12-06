export function registerDesktopCapture({
  ipcMain, session, desktopCapturer, getHostFrame, origin, platform,
}) {
  let mutedFrame = null;
  ipcMain.handle("airspan:set-mute-for-next-capture", (event, enabled) => {
    const frame = event.senderFrame;
    if (
      platform !== "win32" || !frame ||
      frame !== getHostFrame() || new URL(frame.url).origin !== origin
    ) {
      throw new Error("Local audio controls require the Windows desktop app.");
    }
    mutedFrame = enabled === true ? frame : null;
  });

  session.setDisplayMediaRequestHandler(
    async (request, callback) => {
      const muteLocal = mutedFrame !== null && request.frame === mutedFrame;
      if (muteLocal) mutedFrame = null;
      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
        });

        if (!sources.length) {
          callback({});
          return;
        }

        callback({
          video: sources[0],
          ...(request.audioRequested && { audio: muteLocal ? "loopbackWithMute" : "loopback" }),
        });
      } catch (error) {
        console.error(
          '[AirSpan] display capture failed:',
          error,
        );

        callback({});
      }
    },
  );
}
