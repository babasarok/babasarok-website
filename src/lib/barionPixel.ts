const BARION_PIXEL_SCRIPT_URL = "https://pixel.barion.com/bp.js";

export function loadBarionPixel(pixelId?: string): void {
  if (!pixelId || globalThis.window.barion_pixel_id === pixelId) {
    return;
  }

  const bp: NonNullable<Window["bp"]> =
    globalThis.window.bp ??
    function (...args: unknown[]) {
      (bp.q ??= []).push(args);
    };

  bp.l = Date.now();
  globalThis.window.bp = bp;
  globalThis.window.barion_pixel_id = pixelId;

  const script = document.createElement("script");
  script.async = true;
  script.src = BARION_PIXEL_SCRIPT_URL;
  const firstScript = document.getElementsByTagName("script").item(0);

  if (firstScript?.parentNode) {
    firstScript.parentNode.insertBefore(script, firstScript);
  } else {
    document.head.append(script);
  }

  bp("init", "addBarionPixelId", pixelId);
}
