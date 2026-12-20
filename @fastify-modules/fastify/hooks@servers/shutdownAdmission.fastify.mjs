// @DOC Shutdown admission phase: stop accepting HTTP connections (listener closed, idle keep-alive connections dropped); in-flight responses continue into the drain phase.
import { stopAdmission } from "../include/shutdown.mjs";
export default function shutdownAdmissionFastify() {
    stopAdmission(this.fastify);
}
