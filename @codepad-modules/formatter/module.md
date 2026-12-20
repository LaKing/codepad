# formatter - Prettier-based code formatting RPC

Formats a file's content with Prettier, selecting the parser from the file extension. Fixed style: `tabWidth: 4`, `printWidth: 180`, `semi: true`, `proseWrap: "never"`.

## Contracts

- **Three return shapes.** Unknown extension → `null`. Success → `{ content }`. Any parse/format failure → `{ mistakes }`, where `mistakes` is the caught Prettier error object (not a string). Callers must branch on all three.

## Pitfalls

- **Svelte is NOT actually supported.** The extension map and the `@DOC` header list `.svelte`, but `prettier-plugin-svelte` is not a dependency (`package.json` declares only `prettier`) and no `plugins` array is passed to `prettier.format`. Prettier therefore cannot resolve the `svelte` parser and throws, so formatting a `.svelte` file always returns `{ mistakes }` — never formatted output. Any doc claiming Svelte support is wrong.
