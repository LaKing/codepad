# multilingual-support - inline ¤¤&lang marker translation

Resolves inline multilingual strings of the form `¤¤&en English text ¤¤&hu Magyar szöveg ¤¤` into a single language, and defines the framework's language registries (`ß.LANGUAGES`, `ß.DATA_LANGUAGES`, `ß.DEFAULT_LANG`).

## Contracts

Marker grammar (`ß.translateString(lang, data)`): the string is split on `¤¤`; any chunk after a separator (`i > 0`) starting with `&` is emitted only when it begins with exactly `&<lang> ` (prefix, language code, one space), with that prefix and the chunk's final character stripped. Chunk `0` and chunks not starting with `&` pass through verbatim for every language, so plain text starting with `&` (such as HTML entities) and untagged text surrounding tagged sections stay intact. No validation — callers go through `ß.translate`/`ß.translator` for that.

Language resolution (`ß.getLang(arg)`): a string arg is taken as the language code itself; an object is probed in order `arg.lang` → `arg.session.lang` → `arg.handshake.session.lang` (socket.io); a function arg is called and its return value used; anything else yields `ß.DEFAULT_LANG` (`"en"`).

- `ß.translate(langSource, data)` — resolves the language from the first argument via `ß.getLang`, then translates `data`: strings directly, arrays/objects deep-copied with every nested string translated, other values returned unchanged.
- `ß.translateEn(data)` — the same recursion hard-wired to `"en"`. The high-level loggers (`ß.error`, `ß.notice`, `ß.message` in @boilerplate/logging) run their arguments through it when it exists, so log output is always English.
- `ß.translator(langSource)` — returns a reusable translator function bound to the resolved language; the returned function carries the resolved code as `.lang`.
- `ß.translateComplete(lang, data)` — `ß.translate` with a fallback: a text whose `lang` part is missing or blank comes out in `ß.DEFAULT_LANG`, another registered language, or any other tagged one, chosen once for the whole string. `lang` is a code, not a source. A string without `¤¤&` is returned as it is. Used by the collection export.
- `ß.tagText({ en, hu })` — composes the tagged string; `ß.translateString` gives each text back exactly, also one that holds `¤¤`.
- `ß.LANGUAGES` / `ß.DATA_LANGUAGES` — plain objects `{ en: "English", hu: "Magyar" }` at runtime (the core loader calls the anonymous exports). `ß.LANGUAGES` drives UI language selection; `ß.DATA_LANGUAGES` drives which languages multilingual data fields fan out to (vuetiform documentParser).

## Pitfalls

- Argument order is `ß.translate(langSource, data)` — the language hint comes first, the content second.
- Every tagged chunk needs a space before the closing/next `¤¤`: extraction drops the chunk's last character, so `¤¤&en Hello¤¤` yields `"Hell"`.
- A language missing from a fully-tagged string resolves to the empty string — `translateString` has no fallback to the default language.

## The verbatim fence

`ß.translate`, `ß.translateEn`, `ß.translator` and `ß.translateComplete` share one walk
(`include/translateGraph.mjs`), which takes every string of an object graph through `ß.translateString` (`translateComplete`: through its fallback first),
which splits on `¤¤` and keeps the chosen language's chunk. That is right for
display text and WRONG for a payload being shown to a human as its own bytes —
admin-authored source, a stored formula, a diff — because such a payload may
legitimately contain `¤¤`.

So one arm of the recursion is a fence: **an object carrying `verbatim: true` is
returned as is, and the walk does not descend into it.** Nothing inside is
translated, capped or re-serialized, whichever of the entry points the
payload meets (a channel response, a notification, a log line). The marker sits on the NODE, so nothing is
fenced by accident of key naming, and a composite payload keeps its translatable
label outside the fence:

```js
{
    label:  "¤¤&en Formula source ¤¤&hu A képlet forrása ¤¤",   // translated
    source: { verbatim: true, bytes: "<exact source>" },        // untouched
}
```

First consumer: the supervised-confirmation card of
`database.collection-definition` (`assistant-format-authoring`). Pinned by
`@ai-modules/assistant/selftest@worker/confirmation-verbatim-fence` — hosted
there because this module carries no `module.mjs` and its selftest folder
registers nothing, and because the fence's consumer is that module's. That the
three entry points walk alike (fence, copy, a `__proto__` data key kept as a key)
is pinned by `@system-modules/tester@dev/selftest@worker/bilingual-markers`.
