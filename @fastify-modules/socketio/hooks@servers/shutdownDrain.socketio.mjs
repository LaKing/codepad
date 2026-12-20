// @DOC Shutdown drain phase: wait for channel operations admitted before leaving to finish (new ones are refused by the gate), up to the handler budget; what is still running is handed back as `pending` for the coordinator's notice.
import { socketGate } from "../include/socketGate.mjs";
export default async function shutdownDrainSocketio({ remainingMs }) {
    const left = await socketGate.drain(remainingMs());
    return { pending: left.inflight > 0 ? [left.inflight + " socket.io operation(s) still running"] : [] };
}
