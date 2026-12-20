# presence - collaborative cursor, selection, and online-user awareness

Tracks which users are connected, which pad each has open, and their cursor/selection, then broadcasts that awareness so every client can render remote collaborators.

## Contracts

- **Two server-side indexes** (`store@servers/Presence.mjs`): `presenceMap` (`sid` -> `{ username, colorIndex, pad, cursor }`) and `padIndex` (absolute pad path -> `Set<sid>`), kept consistent on every cursor move. `colorIndex` is assigned round-robin from a fixed 10-color palette.
- **Broadcasts are debounced.** Per-pad presence is coalesced at 100ms and global presence at 300ms (`socket/Presence.mjs`).
- **Disconnect emits synchronously to avoid ghost users.** On socket disconnect the handler cancels the pending debounced timers and then emits the post-departure pad-presence and global-presence state **synchronously** — otherwise the cancelled debounce would never fire and the departed user would linger on other clients.
- **Read APIs feed other modules.** `getFilePresence` (pad -> viewing users) is what `pad`'s `getOpenPads` MCP tool reports; `getPadPresence`/`getGlobalPresence` drive the collaborators panel.

## Pitfalls

- **`disconnect` cleanup is wired in two places** — the `socket/Presence.mjs` disconnect handler and the dedicated `hooks@servers/socket.presence-disconnect.mjs` hook both call `Presence.disconnect(sid)`. This is intentional and idempotent (the second call is a no-op), so removing one still leaves state cleaned but drops the corresponding broadcast.
