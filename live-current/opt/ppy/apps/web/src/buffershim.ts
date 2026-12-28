// Some Web3 wallet SDKs expect Node's Buffer global in the browser.
import { Buffer } from "buffer"
const g = globalThis as unknown as { Buffer?: unknown }
if (typeof g.Buffer === "undefined") g.Buffer = Buffer
export {}
