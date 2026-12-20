// @DOC Name of the session cookie — ß.STARTER plus the instance tag
/* @DOC
The session cookie has always been named after the entry file (`ß.STARTER`),
which separates two APPLICATIONS on one host for free but not two INSTANCES of
one application. Appending `ß.INSTANCE_TAG` — the instance's declared name
(`INSTANCE=<name>` in its own `.env`, delivered by the master) — closes that:
cookies ignore the port, so without it a stage login clobbers production's
handoff mid-flow.

The name rather than the public port, because a name survives a port change and
reads legibly in a cookie jar. The Mongo session COLLECTION keeps the bare
`ß.STARTER` name — each instance has its own mongod — so no live session is
invalidated and the production entry file never has to be renamed. An instance
that declares no name is untagged and this is byte-identical to `ß.STARTER`.
*/
export default () => ß.STARTER + (ß.INSTANCE_TAG || "");
