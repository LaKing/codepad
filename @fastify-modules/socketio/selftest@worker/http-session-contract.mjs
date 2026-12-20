// @DOC Session extension reads decryptSession's request.session and saves only for the still-connected owner.
import assert from "node:assert/strict";
import { readHttpSession, updateHttpSession, logoutHttpSession } from "../include/http-session.mjs";
export default async function () {
    let touches = 0, saves = 0, loggedOut = 0;
    const session = { sessionId: "verified", user_id: "owner", touch() { touches++; }, save(done) { saves++; done(); } };
    const fastify = { decryptSession(_id, request, done) { request.session = session; done(); } };
    const socket = { connected: true, data: { user_id: "owner" } };
    assert.equal(await readHttpSession(fastify, "signed"), session);
    assert.equal(await updateHttpSession(fastify, "signed", socket, value => value.touch()), true);
    assert.equal(touches, 1); assert.equal(saves, 1);
    socket.data.httpSessionId = "verified";
    const logout = async value => { assert.equal(value, session); loggedOut++; return true; };
    assert.equal(await logoutHttpSession(fastify,"signed",socket,logout),true);
    socket.data.httpSessionId = "wrong";
    assert.equal(await logoutHttpSession(fastify,"signed",socket,logout),false);
    socket.data.httpSessionId = "verified";
    socket.data.user_id = "other";
    assert.equal(await logoutHttpSession(fastify,"signed",socket,logout),false);
    assert.equal(loggedOut,1);
    assert.equal(await updateHttpSession(fastify, "signed", socket, value => value.touch()), false);
    assert.equal(saves, 1);
    await assert.rejects(readHttpSession({ decryptSession(_id, _request, done) { done(new Error("broken store")); } }, "signed"), /broken store/);
}
