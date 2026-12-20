// @DOC The process-wide socket.io operation gate instance, bound to the thread's shutdown state (audit 204).
import { createShutdownGate } from "./shutdownGate.mjs";
export const socketGate = createShutdownGate({ state: () => ß.shutdown?.state?.() || "running" });
