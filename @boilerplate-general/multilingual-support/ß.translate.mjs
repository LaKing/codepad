// @DOC Translates strings/objects for given language — with one fence: a node marked `verbatim: true` is DATA, not display text, and is handed on untouched
/* @DOC
## The verbatim fence

`translate` walks EVERY string of an object graph and hands each to
`ß.translateString`, which splits on `¤¤` and keeps the chunk of the chosen
language. That is right for display text and WRONG for a payload that is being
shown to a human AS ITS OWN BYTES — admin-authored source code, a stored
formula, a diff — because such a payload may legitimately contain `¤¤` and the
splitter would silently rewrite it. A human deciding whether to approve source
must see the source, not a language chosen out of it.

So one arm of the recursion is a fence: an object carrying `verbatim: true` is
returned AS IS, and the walk does not descend into it. Nothing inside is
translated, capped, escaped or re-serialized — no parser runs there at all.
The walk is `include/translateGraph.mjs`, shared with `ß.translateEn` and
`ß.translator`, so the fence holds on every way a payload is translated.

The marker sits on the NODE, not on a key name, so a fenced payload is always
explicit at its own site and nothing is fenced by accident. Composite payloads
keep their translatable label OUTSIDE the fence:

    {
        label:  "¤¤&en Formula source ¤¤&hu A képlet forrása ¤¤",   // translated
        source: { verbatim: true, bytes: "<exact source>" },        // untouched
    }

The first consumer is the supervised-confirmation card of
`database.collection-definition` (`@ai-modules/assistant/include/
riskConfirmation.mjs`), where the operator is approving a formula's source and
the statement they read must not be forgeable from it. Pinned by
`@ai-modules/assistant/selftest@worker/confirmation-verbatim-fence.mjs`, which
lives with the confirmation it fences rather than here, because it drives the
REAL `confirmationFor` through this function in both languages (the test's own
header states the hosting decision).
*/
import { translateGraph } from "./include/translateGraph.mjs";

// ß.translate.MODULE_URL: a selftest's child process, which has no ß, imports this file from it.
export const MODULE_URL = import.meta.url;

export default function translate(arg, data) {
    // we do some extended guessing and checking
    const lang = ß.getLang(arg);

    if (typeof data === "string") return ß.translateString(lang, data);
    if (typeof data === "object" && data) return translateGraph(lang, data);
    return data;
}
