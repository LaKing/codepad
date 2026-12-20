# codemirror - Global vue-codemirror editor plugin registration

Frontend Vue plugin compound that registers `vue-codemirror` globally via `app.use`, so `<codemirror>` is available app-wide with default options (`indentWithTab: true`, `tabSize: 2`, autofocus/disabled off).

## Pitfalls

- **README path is stale.** `README.md` refers to `/@vue3-modules/codemirror` and a file `main.codemirror.mjs`; neither exists. The actual plugin is `@codepad-modules/codemirror/vue/main-compounds/codemirror.mjs`.
- **No language/extension wiring here.** `vue.sh` installs many `@codemirror/lang-*`, `@codemirror/collab`, themes, etc., but this file configures only global defaults — the `extensions` option is commented out. Language modes, themes, and the collab extension are supplied elsewhere (e.g. the `pad` module), not by this registration.
