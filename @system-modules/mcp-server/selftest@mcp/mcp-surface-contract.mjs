// @DOC Selftest: the `initialize` instructions fall back to a safe default when no module contributes, and a dispatch with no session gets no prompt or resource, even one every user may use; that refusal is not reported as a fault, an exception of a contribution is
//
// No fixtures and no route, so it runs on every deployment, production included. The off-route server is the exported
// factory over InMemoryTransport with no `authInfo`, the only way to present the handlers with no session (the route 401s
// first; release-profile-mcp.mjs case 3 does the same for tools). Where a hook has a handler, `withStub` answers it in
// this test's own async context only (InMemoryTransport dispatches in the caller's context), so the omission is proved
// against a contribution that is really there; a composition without the hook serves nothing to omit.
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { composeInstructions, DEFAULT_INSTRUCTIONS } from "../include/surfaces.mjs";

const INVALID_PARAMS = -32602;
const RESOURCE_NOT_FOUND = -32002;
const INTERNAL_ERROR = -32603;

const withHook = (hook, stub, body) => (hook ? hook.withStub(stub, body) : body());

async function offRoute(fn) {
    const server = await ß.mcpServer.create();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "mcp-surface-contract", version: "1.0.0" }, { capabilities: {} });
    try {
        await server.connect(serverTransport);
        await client.connect(clientTransport);
        return await fn(client);
    } finally {
        try {
            await client.close();
        } catch {
            /* ignore */
        }
        try {
            await server.close();
        } catch {
            /* ignore */
        }
    }
}

async function refusal(promise) {
    try {
        await promise;
        return null;
    } catch (error) {
        return typeof error?.code === "number" ? error.code : String(error?.message ?? error);
    }
}

export default async function mcpSurfaceContract() {
    // 1. Composition: non-empty strings in hook order, anything else ignored, nothing left → the default.
    assert.ok(DEFAULT_INSTRUCTIONS.trim().length > 0, "the default instructions are not empty");
    for (const empty of [{}, { a: " ", b: 5, c: null }, null, undefined, "text", ["text"]]) {
        assert.equal(composeInstructions(empty), DEFAULT_INSTRUCTIONS, "no usable contribution gives the default: " + JSON.stringify(empty));
    }
    assert.equal(composeInstructions({ a: " One. ", b: "", c: "Two." }), "One.\n\nTwo.");

    // 2. No contribution → the default reaches `initialize`.
    await withHook(
        ß.hooks.mcpInstructions,
        () => ({}),
        () => offRoute(async (client) => assert.equal(client.getInstructions(), DEFAULT_INSTRUCTIONS, "with no contribution, initialize carries the default instructions")),
    );

    // 3. A contribution reaches `initialize`; with no session, no prompt or resource is listed or served.
    const prompts = () => ({ "contract.open": { permission: "authenticated", get: () => "contract" } });
    const resources = () => ({
        "contract-open": { uri: "contract://open", permission: "authenticated", read: () => "contract" },
        "contract-item": { uriTemplate: "contract://item/{id}", permission: "authenticated", read: () => "contract" },
    });
    await withHook(
        ß.hooks.mcpInstructions,
        () => ({ contract: "Contract instructions." }),
        () =>
            withHook(ß.hooks.mcpPrompts, prompts, () =>
                withHook(ß.hooks.mcpResources, resources, () =>
                    offRoute(async (client) => {
                        if (ß.hooks.mcpInstructions) assert.equal(client.getInstructions(), "Contract instructions.", "a contribution reaches initialize");
                        const capabilities = client.getServerCapabilities() || {};
                        assert.ok(capabilities.prompts && capabilities.resources, "initialize declares the prompts and resources capabilities");
                        assert.deepEqual((await client.listPrompts()).prompts, [], "no session lists no prompt");
                        assert.deepEqual((await client.listResources()).resources, [], "no session lists no resource");
                        assert.deepEqual((await client.listResourceTemplates()).resourceTemplates, [], "no session lists no resource template");
                        // A refusal is a protocol reply, not a fault: it writes no error line (module.md, Security contract).
                        const { errors } = await ß.selftest.captureErrors(async () => {
                            assert.equal(await refusal(client.getPrompt({ name: "contract.open", arguments: {} })), INVALID_PARAMS, "no session: prompts/get is refused");
                            assert.equal(await refusal(client.readResource({ uri: "contract://open" })), RESOURCE_NOT_FOUND, "no session: resources/read is refused");
                            assert.equal(await refusal(client.readResource({ uri: "contract://item/1" })), RESOURCE_NOT_FOUND, "no session: a template read is refused");
                        });
                        assert.deepEqual(errors, [], "a refused request is reported as a fault");
                    }),
                ),
            ),
    );

    // 4. An exception inside the actor runner is still a fault: the request fails and đ reports it. The runner is the
    //    permissions module's (module@mcp.mjs); a composition without it, or without the hook, has no such path.
    if (!ß.hooks.mcpPrompts || !ß.modules().includes("permissions")) return;
    const broken = () => {
        throw new Error("contract prompt fault");
    };
    const { result, errors } = await ß.selftest.captureErrors(() =>
        ß.hooks.mcpPrompts.withStub(broken, () => offRoute((client) => refusal(client.getPrompt({ name: "contract.open", arguments: {} })))),
    );
    assert.equal(result, INTERNAL_ERROR, "an exception fails the request as an internal error");
    assert.ok(
        errors.some((entry) => entry.source === "đ" && entry.error?.message === "contract prompt fault"),
        "an exception is reported as a fault",
    );
}
