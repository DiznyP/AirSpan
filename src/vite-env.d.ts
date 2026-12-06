
interface Window {
  airspanDesktop?: {
    setMuteForNextCapture?: (enabled: boolean) => Promise<void>;
    getPairingOrigin?: () => Promise<string>;
  };
}
