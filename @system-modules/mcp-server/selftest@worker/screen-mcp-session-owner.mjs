// @DOC Before approvals can trust MCP origins, the real HTTP route must reject foreign actors and clients on every session operation.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { sessionOwner, ownsSession } from "../include/sessionOwner.mjs";

const run = promisify(execFile);

export default async function () {
    const session = { user_id: "alice", oauth_client_id: "client" };
    const owner = sessionOwner(session);
    session.user_id = "bob";
    assert.equal(owner.actor, "alice");
    assert.ok(Object.isFrozen(owner));
    assert.equal(ownsSession({ owner }, session), false);
    for (const invalid of [undefined, {}, { user_id: "" }, { user_id: 1 }, { user_id: "alice", oauth_client_id: null }])
        assert.equal(sessionOwner(invalid), null);
    const harness = new URL("./include/sessionOwnerHarness.mjs", import.meta.url).href;
    await run(process.execPath, ["--input-type=module", "-e", `import { runSessionOwnerHarness } from ${JSON.stringify(harness)}; await runSessionOwnerHarness();`], { timeout: 20000 });
}
