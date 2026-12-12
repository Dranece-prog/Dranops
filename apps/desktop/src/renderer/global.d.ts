import type { DesktopApi } from '../shared/contract.js';

declare global {
  interface Window {
    /** Exposed by the preload script. */
    readonly dranops: DesktopApi;
  }
}
