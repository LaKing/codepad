// @DOC The v1 aid release profile — the closed allowlist of aid identities that may register at all
/* @DOC
## Aid release profile

The v1 release ships **document writes and nothing that authorizes itself**: no
COLLECTION removal, no schema / format / permission authoring, no rawjson
mutation, no vmFunction authoring, no seed authoring and no browser driving
beyond the user's OWN open tab through the in-app admin assistant
(`interaction-aid.ui-interaction`, see its line below).

Document REMOVAL is in, since `assistant-document-authoring`. It was withheld
while the denial had to be expressed at aid granularity — an aid-level grant
cannot say "create and update yes, delete no" — but the framework already
expresses it exactly, per collection, in `CollectionDocumentsRemove`, which
`deleteDocument` (and only it) enforces. Remove therefore rejoined
`database.database-write` under that scope plus the destructive-class supervised
confirmation, and `database.database-delete` no longer exists as an identity.

That is a statement about which CAPABILITIES exist, not a claim that every
shipping call is reversible. Several shipping ones are not, and the classifier
says so: `user-aid.user-account` `userLogout` is `destructive` (it ends the
actor's session), `zerotier.zerotier` `deleteNetwork` and `syncNetwork` are
`destructive`, `createNetwork`/`authorizeClient`/`assignUserToClient` are
`structural`, and an in-place `updateDocument` on a collection whose save path
writes no version snapshot is `destructive` too. A supervised personality
confirms each of those where its surface can ask and is refused elsewhere.

This file decides which aid identities EXIST. Whether a call that reaches one of
them stops for a human is a different question, answered elsewhere and per call:
`@ai-modules/assistant/include/riskClassification.mjs` classifies it and the
personality's operating MODE decides who answers (`include/operatingMode.mjs`).
Since `assistant-operating-modes` an operator may declare a personality
`autonomous`, and a non-`safe` call of one then executes with no confirmation —
audited as such — unless its table row bars it (a document removal, a definition
change, an outgoing report). This profile is therefore the floor under both modes and not a
supervision guarantee: what an autonomous personality can reach is exactly what
is listed below, which is why the list stays narrow.

This file is the code-owned list of the aid identities that release therefore
allows to exist. It is enforced in `registerExports(module, "aid", table)` — the
ONE kernel funnel every aid enters, file-loaded (`@boilerplate-loaders/aid`) or
dynamically registered (`@ai-modules/custom-aids`). An identity that is not on
the list **is not registered**, so:

- `ß.ModuleManager.resolveRunner("aid", …)` cannot resolve it (direct call),
- `listSurface("aid")` cannot enumerate it (MCP `tools/list`, the assistant's
  eligible-aid pool, the personality form's pickers),
- MCP `tools/call` by exact name answers `Tool not found` (the call path
  resolves a caller-supplied name independently of the listing),
- `{allTools: true}` on any grant path means "every REGISTERED aid", which is by
  construction every SHIPPING aid.

Being registered as an aid IS the reachable surface. That is why a withheld
capability gets no entry at all — not a hidden one, not a stubbed one, not one
flagged ungrantable, and not one keyed on run mode (`ß.DEV` tracks WHICH HOST
this is, not what may be exposed: this project's own development box reports
`MODE: production`).

**Revoke, not delete.** Every withheld aid's source stays in the tree, dormant,
for post-ship hardening — and it is classified in advance, so a later line on the
shipping list is a grant decision and not also a classification decision. What
`registerExports` keeps of a denied identity is its declared ARGUMENT NAMES and
nothing else (`ß.ModuleManager.withheldAidDeclaration`): no runner, no schema
object, no reachable surface. That exists so the classifier's advance
descriptions can be checked against the aid's real input shape while it is still
dormant. The capability behind a withheld aid, where it still has a non-grant
consumer, stays reachable on the CLI/`run` surface — which is an operator
surface, not a grant surface:

| Withheld aid | Capability retained at |
|---|---|
| `document-seeder.database-seed-write` | `run/writeSeedDocument.mjs` + `run/applySeedFile.mjs` |
| `ui-snapshots.capture-snapshot` | `rpc/captureOnThread@servers.mjs` |

### Adding an aid

A NEW aid does not register until its identity is added here — fail-closed by
omission, so a schema-authoring or permission-authoring aid written later is
ungrantable on arrival rather than denied by a name nobody updated. Adding a
line to `SHIPPING_AIDS` is the review event.
*/

// Every aid identity ("<module>.<name>") the v1 release ships. Category in the
// comment: it is the aid's own declaration, repeated here only so the grant
// consequence of a line is readable without opening the aid. Where a shipping
// identity carries a non-`safe` operation, the comment says which — shipping is
// not the same as reversible, and a supervised personality confirms those or, on a
// surface that cannot ask, is refused.
const SHIPPING_AIDS = Object.freeze([
    "system-aid.date-and-time", //          basic
    "system-aid.system-log", //             basic
    "user-aid.user-account", //             basic — `userLogout` is classified DESTRUCTIVE (it ends the actor's session)
    "interaction-aid.read-screen", // ui-read — semantic application view, no UI mutations
    // ui — the admin assistant operates the user's OWN open tab through channelio
    // (assistant-channelio-interaction, owner decision 2026-09-24): lists components,
    // sets their Interactive values, presses their Reactions, navigates. In-app only
    // (refused without the chat's socket; `ui` is outside every MCP ceiling), owner-
    // bound to the ambient actor, handlers run with the user's own permissions.
    // Actions declared `{ destructive: true }` are classified destructive and confirm unless
    // the user's own preference waives it. THIS LINE IS THE REVIEW EVENT.
    "interaction-aid.ui-interaction",
    "database.database-read", //            data-read
    // data-write — create/update/duplicate/delete, targets gated by the unconditional
    // write-target gate. `deleteDocument` came back here in assistant-document-authoring:
    // the aid-level grant could not express "create and update yes, delete no", but the
    // PER-COLLECTION `CollectionDocumentsRemove` scope can, and the supervised
    // confirmation for the destructive class states what will be lost before it happens.
    // An autonomous personality creates, updates and duplicates unasked; delete is barred.
    // That review is the one this list's "adding a line is the review event" rule asks
    // for; an update on an unversioned target is DESTRUCTIVE for the same reason.
    // `attachChatFile` (chat uploads into a files field) joined it under the same review: structural,
    // confirmed under supervision, and run unconfirmed (audited) for an autonomous personality by owner decision.
    "database.database-write",
    // data-write — collection-definition authoring (assistant-format-authoring).
    // THIS LINE IS THE REVIEW EVENT the rule above asks for, and it admits ONE
    // documented exception to the "vmFunction authoring is not in the v1 release
    // profile" row below: `setFieldFormula` authors a datafield's own
    // `getValues`/`getFilter` source. It is admitted under mandatory human
    // confirmation and nothing less — the row is classified DESTRUCTIVE and
    // `autonomousBarred`, so an autonomous personality cannot reach it at all, the
    // aid refuses at the EXECUTION point any call carrying no server-minted
    // confirmation, and the exact source is shown to the human byte-for-byte
    // before it is stored. `removeDatafield`, `removeCollectionDefinition` and
    // `setCollectionPermissions` carry the same machinery; the structural rows
    // (create/add/structure/options) confirm on a supervised personality and refuse
    // every payload carrying code.
    "database.collection-definition",
    // data-write — reads and patches the signed-in user's UNSAVED draft of a document
    // (assistant-draft-editing). It ships because the capability it adds is strictly
    // narrower than `database.database-write`, which is already on this list: a draft is
    // work the human has not committed, the human's Save is the only thing that promotes
    // it, and this aid imports neither `promoteDraft` nor `adoptDraft` — the module graph,
    // not a runtime check, is what withholds promotion. Every collection is off until its
    // definition opts in, sensitive fields are omitted from reads and refused as patch
    // targets, and the applied batch is one click to undo in the editor.
    "document-drafts.document-draft",
    // data-write — lists and runs the stored fox actions an operator opted in (`headless` on the foxaction document), as
    // the actor, under the action's allowedSubjects. runAction is classified by the action's own declared risk
    // (structural | destructive, never safe), bound to the reviewed code by its actionHash, and every headless run
    // refuses hard deletion at the database layer (`removalRefused`). THIS LINE IS THE REVIEW EVENT.
    "fox-actions.fox-action",
    // basic — lists the scanned codes and pictures of the caller's own live Fox session and shows one picture to the model.
    // Writes nothing; the session comes from the calling socket, so a call without one (MCP, admin) is refused. Safe.
    // THIS LINE IS THE REVIEW EVENT.
    "fox-conversation.fox-session",
    // data-write — D250 application aids for MCP parity with the hq.hangmaffia.hu workspace (issue 2026-12-11-expose-
    // d250-hq-and-fox-domain-operations…). Each runs the same run@servers procedure as its HQ page, in the actor's own
    // context: the procedure checks the page's collection grant, and the domain leaf judges the step. Reads are safe;
    // every write is STRUCTURAL and none removes a document. Classified in @ai-modules/assistant/include/
    // riskApplicationRows.mjs. THESE LINES ARE THE REVIEW EVENT.
    // Service jobs: list/read/intake, the job steps; archive (soft, closed jobs, administrators) and settleNow are
    // barred for an autonomous personality.
    "hangmaffia-szerviz.service-jobs",
    // Mission staffing: own commitments, open roles, a mission's page, take/withdraw/release, evidence, decisions; a new
    // mission, and a mission put under another one (the latter for holders of the admin thread only, as its page).
    "coordination.mission-staffing",
    // The HQ pages. Data-read: one asset with a signed address of a photo, valid for 5 minutes; the admin's vCard export.
    "assets.asset-page",
    // Bulk asset registration (devices, containers, cables) in one call: plan (safe) and register (structural, reuses
    // unassigned markers.barcodes rows, refuses conflicts before writing, never deletes).
    "assets.asset-registration",
    "company.contacts-export",
    // Own ledgers and the Technikusok invoice upload; own iCal link and bug reports to devpanel. Writes barred for autonomy.
    "company.hq-finance",
    "hangmaffia.hq-workspace",
    // Photos of the Fox field work, which a headless Fox action cannot take: a chunked upload onto a document the actor may
    // write, through Fox's own media commit, and signed addresses of stored ones. The two writes are barred for autonomy.
    "hangmaffia.field-photos",
    "document-seeder.database-seed-read", // data-read — reads seed SOURCE, writes nothing
    "datamemory.sensor-data", //            data-read
    "documentation.documentation", //       system
    "usage.system-metrics", //              system
    "zerotier.zerotier", //                 system — `deleteNetwork`/`syncNetwork` DESTRUCTIVE, create/authorize/assign STRUCTURAL
    // report — opens a devpanel issue from a person's report (devpanel-reporter). It
    // sends text OUTSIDE the deployment, to the target in the deployment's own config,
    // never to a caller-named one. Classified STRUCTURAL and barred for autonomous
    // personalities: the person reads the exact report (verbatim) and confirms it, and
    // the aid sends only those bytes. THIS LINE IS THE REVIEW EVENT.
    "devpanel-reporter.report-issue",
    // display — shows validated display blocks (stat, table, chart, card) in the
    // calling chat (conversation-blocks). It writes nothing: the blocks are stored
    // with the chat, and a block that names a source reads it with each viewer's own
    // permissions at render. `display` is outside every MCP ceiling. Safe.
    "conversation-blocks.show-blocks",
    // display — offers a choices or form block in the calling chat (conversation-blocks). It writes nothing: the
    // answer becomes the user's next message, or a bind form's target runs through the same grant, mode and
    // confirmation gates as a direct call of that tool. Only a build with a claim route offers it. Safe.
    "conversation-blocks.ask",
    "mcp-server.ping", //                   mcp — the MCP server's own transport tools
    "mcp-server.listTools", //              mcp
    "mcp-server.serverInfo", //             mcp
    // system — codepad's editor-awareness and navigation tools (@codepad-modules/pad
    // aid@mcp). They read the live editor state (workspaces, open pads, pad content)
    // and steer the user's OWN view (open a file, move the cursor, fold a tree node).
    // They drive the IDE the operator is sitting in, not an arbitrary browser: every
    // operation is a broadcast to that user's connected clients and none of them
    // writes a file, so all six are `safe`. Owner-approved 2026-09-20.
    "pad.getWorkspaces", //                 system
    "pad.getOpenPads", //                   system
    "pad.getPadContent", //                 system
    "pad.openPad", //                       system
    "pad.cursorPosition", //                system
    "pad.toggleFolder", //                  system
    "tester@dev.actor-probe", //            selftest — fixture aid of a @dev module (absent from production by construction); no personality scope names `selftest`
    "tester@dev.risk-probe", //             selftest — same, for the operating-mode risk gate: one operation per risk class plus an unclassified one
    "tester@dev.command-probe", //          selftest — same, for the command adapter (ß.commandAid) and the commandPlan gate state
]);

// The identities deliberately WITHHELD, with the denied-capability row each
// one serves. Membership here changes nothing — omission from SHIPPING_AIDS is
// what denies — it only makes the boot line say why, and separates "withheld on
// purpose" from "nobody has classified this yet".
const WITHHELD_AIDS = Object.freeze({
    "ui-snapshots.capture-snapshot": "browser/UI driving is not in the v1 release profile — capture is retained on the CLI via ui-snapshots rpc captureOnThread",
    "vmfunctions.vm-function": "vmFunction authoring is not in the v1 release profile",
    "document-seeder.database-seed-write": "seed authoring is not in the v1 release profile — seed capture is retained on the CLI via document-seeder run writeSeedDocument / applySeedFile",
});

// A whole MODULE withheld, for the case where the identities are not
// code-owned. Operator-authored custom aids are named by their document, so
// there is nothing stable to allowlist — and their body is stored,
// live-reloadable COMMAND-tier VM code, which the framework's own trust model
// equates with writing server-side code
// (@database-modules/vmfunctions/module.md § Trust Model). A classification the
// candidate can edit is not a classification, so the whole module is withheld
// rather than any member of it admitted.
const WITHHELD_MODULES = Object.freeze({
    "custom-aids": "operator-authored custom aids are not in the v1 release profile — their body is stored, live-reloadable VM code, so no code-owned classification of one survives an edit of it",
});

const SHIPPING = new Set(SHIPPING_AIDS);

// Returns null when the identity ships, otherwise the reason it does not.
export function aidReleaseDenial(module, name) {
    const id = String(module) + "." + String(name);
    if (SHIPPING.has(id)) return null;
    if (Object.prototype.hasOwnProperty.call(WITHHELD_MODULES, String(module))) return WITHHELD_MODULES[String(module)];
    return WITHHELD_AIDS[id] || id + " is not in the v1 release profile (unclassified aid identities are denied by omission)";
}

// True when the denial is a DECLARED withholding rather than an unknown
// identity. The two are logged differently: a declared withholding is expected
// at every boot, an unknown identity is a review event.
export function aidReleaseWithheld(module, name) {
    if (Object.prototype.hasOwnProperty.call(WITHHELD_MODULES, String(module))) return true;
    return Object.prototype.hasOwnProperty.call(WITHHELD_AIDS, String(module) + "." + String(name));
}

// The modules withheld wholesale, for the selftest and for documentation.
export function withheldAidModules() {
    return Object.keys(WITHHELD_MODULES);
}

// Fresh copies — the canonical data is never handed out.
export function shippingAidIdentities() {
    return [...SHIPPING_AIDS];
}

export function withheldAidIdentities() {
    return Object.keys(WITHHELD_AIDS);
}
