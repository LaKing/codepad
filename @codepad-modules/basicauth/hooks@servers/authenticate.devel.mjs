// @DOC Development-only auth hook - allows any username with password "******" when ß.DEV is true and ALLOW_DEVEL_LOGIN is "1"
// Decision: ß.DEV alone is not enough. Every start without NODE_ENV=production is a development start, so a
// public installation could otherwise open itself to anyone who knows this password.
/* global ß */
export const index = 10;

const enabled = () => ß.DEV && process.env.ALLOW_DEVEL_LOGIN === "1";

if (enabled()) ß.ntc("Any username is valid with password: ******");

export default async function devel({ username, password }) {
    if (enabled() && username && password === "******") return { username, source: "devel" };
    return {};
}
