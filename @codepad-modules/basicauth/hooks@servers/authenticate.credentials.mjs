// @DOC Auth hook for the two credential sources — config/users.json entries first, then the userdir (<USERS_DIR>/<user>/.hash, SHA-512 hex; .password is consumed into .hash) — via run/verifyCredentials
// On success it returns the CLAIMED username (route.basicauth still requires o.username === username) and
// the source for the login log. On failure it returns only an advisory `reason` for that log: a `{}`-like
// result with no username, so it can never substitute an identity. Index 20 sits between devel (10) and
// ipauth (30); the order is pinned so the merged `source` is deterministic.
export const index = 20;

export default async function credentials({ username, password }) {
    if (typeof username !== "string" || username === "" || typeof password !== "string") return {};
    const result = await this.run.verifyCredentials({ username, password });
    if (result && result.ok === true && result.username === username) return { username, source: result.source };
    return { reason: result && result.reason ? result.reason : "bad-credentials" };
}
