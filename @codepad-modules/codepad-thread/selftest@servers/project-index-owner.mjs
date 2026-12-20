// @DOC Regression test that pins project indexing to codepad rather than the IPC-only MCP thread
import threadConfiguration from "../threads.mjs";

export default async function () {
    const threads = threadConfiguration({ PORT: 9001, MCP_PORT: 7901 });
    if (threads.codepad.project_index === false)
        throw new Error("codepad must own the authoritative project index");
    if (threads.mcp.project_index !== false)
        throw new Error("mcp must not duplicate codepad's project index and watcher set");
}
