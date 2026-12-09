/// <reference types="gtag.js" />

interface BarionPixelFn {
  (...args: unknown[]): void;
  q?: unknown[][];
  l?: number;
}

declare global {
  interface Window {
    /** Shared GTM queue; the `gtag` shim in Base.astro owns it. */
    dataLayer?: unknown[];
    /** Meta Connect Pixel queue shim; fbevents.js processes it on load. */
    fbq?: (event: string, ...params: unknown[]) => void;
    /** fbevents.js identity-checks `fbq === _fbq` to detect foreign installs. */
    _fbq?: (event: string, ...params: unknown[]) => void;
    /** Barion Pixel queue shim; bp.js processes it on load. */
    bp?: BarionPixelFn;
    barion_pixel_id?: string;
  }
}

// eslint-disable-next-line unicorn/require-module-specifiers
export {};
