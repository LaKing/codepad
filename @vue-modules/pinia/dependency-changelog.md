# Dependency changelog — pinia

<!-- @generated dependency-drift — maintained by the Vue build pipeline (ß.run.npm.drift), newest entry first. Records the module's installed frontend package versions; on drift the publisher's release notes are appended so upgrades are reviewed, not discovered. -->

## 2026-09-06 23:32:26

- `pinia` 3.0.4 → 4.0.3

### pinia 3.0.4 → 4.0.3

#### v4.0.3 (2026-08-12)
### &nbsp;&nbsp;&nbsp;🚀 Features

- **nuxt**: Declare Nuxt 5 compatibility &nbsp;-&nbsp; by @onmax in https://github.com/vuejs/pinia/issues/3166 [<samp>(a94de)</samp>](https://github.com/vuejs/pinia/commit/a94de275)
- **playground**: Update to @vue/repl v4 &nbsp;-&nbsp; by @posva in https://github.com/vuejs/pinia/issues/3163 [<samp>(b19f9)</samp>](https://github.com/vuejs/pinia/commit/b19f9ba8)

### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Guard __VUE_PROD_DEVTOOLS__ in dist output &nbsp;-&nbsp; by @ShreeBohara and **Claude Fable 5** in https://github.com/vuejs/pinia/issues/3168 [<samp>(37144)</samp>](https://github.com/vuejs/pinia/commit/37144871)
- **ssr**: Replace reactive Set/Map state on hydration instead of unioning it &nbsp;-&nbsp; by @winklemad in https://github.com/vuejs/pinia/issues/3162 [<samp>(5bdf2)</samp>](https://github.com/vuejs/pinia/commit/5bdf26c7)
- **types**: Avoid reserved .vue at the end of name &nbsp;-&nbsp; by @posva [<samp>(b0249)</samp>](https://github.com/vuejs/pinia/commit/b0249de0)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.2...v4.0.3)

#### v4.0.2 (2026-07-15)
*No significant changes*

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.1...v4.0.2)

#### v4.0.1 (2026-07-14)
### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Re-add missing types exports field &nbsp;-&nbsp; by @rijkvanzanten in https://github.com/vuejs/pinia/issues/3154 [<samp>(fb217)</samp>](https://github.com/vuejs/pinia/commit/fb217666)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.0...v4.0.1)

#### v4.0.0 (2026-07-14)
<p align="center">
  <a href="https://pinia.vuejs.org" target="_blank" rel="noopener noreferrer">
    <img width="180" src="https://pinia.vuejs.org/logo.svg" alt="Pinia logo">
  </a>
</p>

## Pinia 4

Pinia 4 contains only technically breaking changes: ESM only and upgrading `@vue/devtools-api` which now must be installed alongside pinia. It contains a major refactor of errors and dev warnings with [Nostics](https://nostics.dev). They will ensure detected problems are easier to fix, both by humans and by agents.

### &nbsp;&nbsp;&nbsp;🚀 Features

- Upgrade devtools-api to v8 &nbsp;-&nbsp; by @posva [<samp>(25572)</samp>](https://github.com/vuejs/pinia/commit/255723d7)
- Use nostics for better errors &nbsp;-&nbsp; by @posva [<samp>(f3522)</samp>](https://github.com/vuejs/pinia/commit/f3522434)
- Gracefully skip nullish values in storeToRefs &nbsp;-&nbsp; by @JSap0914 and @posva in https://github.com/vuejs/pinia/issues/3134 [<samp>(cac82)</samp>](https://github.com/vuejs/pinia/commit/cac82630)
- Diagnostic on invalid properties when doing storeToRefs &nbsp;-&nbsp; by @posva [<samp>(e7313)</samp>](https://github.com/vuejs/pinia/commit/e7313597)
- Diagnostic wrong values in plugins &nbsp;-&nbsp; by @posva [<samp>(29835)</samp>](https://github.com/vuejs/pinia/commit/29835d1f)
- Export piniaSymbol &nbsp;-&nbsp; by @cexoso in https://github.com/vuejs/pinia/issues/2973 [<samp>(d715b)</samp>](https://github.com/vuejs/pinia/commit/d715bda4)

### &nbsp;&nbsp;&nbsp;
… (truncated, see release page)

Full diff: https://github.com/vuejs/pinia/compare/v3.0.4...v4.0.3

## 2026-09-06 07:54:34

- `pinia` 4.0.3 → 3.0.4

### pinia 4.0.3 → 3.0.4

No matching GitHub releases found for the span — diff: https://github.com/vuejs/pinia/compare/v4.0.3...v3.0.4

## 2026-09-06 07:27:42

- `pinia` 3.0.4 → 4.0.3

### pinia 3.0.4 → 4.0.3

#### v4.0.3 (2026-08-12)
### &nbsp;&nbsp;&nbsp;🚀 Features

- **nuxt**: Declare Nuxt 5 compatibility &nbsp;-&nbsp; by @onmax in https://github.com/vuejs/pinia/issues/3166 [<samp>(a94de)</samp>](https://github.com/vuejs/pinia/commit/a94de275)
- **playground**: Update to @vue/repl v4 &nbsp;-&nbsp; by @posva in https://github.com/vuejs/pinia/issues/3163 [<samp>(b19f9)</samp>](https://github.com/vuejs/pinia/commit/b19f9ba8)

### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Guard __VUE_PROD_DEVTOOLS__ in dist output &nbsp;-&nbsp; by @ShreeBohara and **Claude Fable 5** in https://github.com/vuejs/pinia/issues/3168 [<samp>(37144)</samp>](https://github.com/vuejs/pinia/commit/37144871)
- **ssr**: Replace reactive Set/Map state on hydration instead of unioning it &nbsp;-&nbsp; by @winklemad in https://github.com/vuejs/pinia/issues/3162 [<samp>(5bdf2)</samp>](https://github.com/vuejs/pinia/commit/5bdf26c7)
- **types**: Avoid reserved .vue at the end of name &nbsp;-&nbsp; by @posva [<samp>(b0249)</samp>](https://github.com/vuejs/pinia/commit/b0249de0)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.2...v4.0.3)

#### v4.0.2 (2026-07-15)
*No significant changes*

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.1...v4.0.2)

#### v4.0.1 (2026-07-14)
### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Re-add missing types exports field &nbsp;-&nbsp; by @rijkvanzanten in https://github.com/vuejs/pinia/issues/3154 [<samp>(fb217)</samp>](https://github.com/vuejs/pinia/commit/fb217666)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.0...v4.0.1)

#### v4.0.0 (2026-07-14)
<p align="center">
  <a href="https://pinia.vuejs.org" target="_blank" rel="noopener noreferrer">
    <img width="180" src="https://pinia.vuejs.org/logo.svg" alt="Pinia logo">
  </a>
</p>

## Pinia 4

Pinia 4 contains only technically breaking changes: ESM only and upgrading `@vue/devtools-api` which now must be installed alongside pinia. It contains a major refactor of errors and dev warnings with [Nostics](https://nostics.dev). They will ensure detected problems are easier to fix, both by humans and by agents.

### &nbsp;&nbsp;&nbsp;🚀 Features

- Upgrade devtools-api to v8 &nbsp;-&nbsp; by @posva [<samp>(25572)</samp>](https://github.com/vuejs/pinia/commit/255723d7)
- Use nostics for better errors &nbsp;-&nbsp; by @posva [<samp>(f3522)</samp>](https://github.com/vuejs/pinia/commit/f3522434)
- Gracefully skip nullish values in storeToRefs &nbsp;-&nbsp; by @JSap0914 and @posva in https://github.com/vuejs/pinia/issues/3134 [<samp>(cac82)</samp>](https://github.com/vuejs/pinia/commit/cac82630)
- Diagnostic on invalid properties when doing storeToRefs &nbsp;-&nbsp; by @posva [<samp>(e7313)</samp>](https://github.com/vuejs/pinia/commit/e7313597)
- Diagnostic wrong values in plugins &nbsp;-&nbsp; by @posva [<samp>(29835)</samp>](https://github.com/vuejs/pinia/commit/29835d1f)
- Export piniaSymbol &nbsp;-&nbsp; by @cexoso in https://github.com/vuejs/pinia/issues/2973 [<samp>(d715b)</samp>](https://github.com/vuejs/pinia/commit/d715bda4)

### &nbsp;&nbsp;&nbsp;
… (truncated, see release page)

Full diff: https://github.com/vuejs/pinia/compare/v3.0.4...v4.0.3

## 2026-09-05 18:29:08

- `pinia` 4.0.3 → 3.0.4

### pinia 4.0.3 → 3.0.4

No matching GitHub releases found for the span — diff: https://github.com/vuejs/pinia/compare/v4.0.3...v3.0.4

## 2026-09-05 05:06:38

- `pinia` 3.0.4 → 4.0.3

### pinia 3.0.4 → 4.0.3

#### v4.0.3 (2026-08-12)
### &nbsp;&nbsp;&nbsp;🚀 Features

- **nuxt**: Declare Nuxt 5 compatibility &nbsp;-&nbsp; by @onmax in https://github.com/vuejs/pinia/issues/3166 [<samp>(a94de)</samp>](https://github.com/vuejs/pinia/commit/a94de275)
- **playground**: Update to @vue/repl v4 &nbsp;-&nbsp; by @posva in https://github.com/vuejs/pinia/issues/3163 [<samp>(b19f9)</samp>](https://github.com/vuejs/pinia/commit/b19f9ba8)

### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Guard __VUE_PROD_DEVTOOLS__ in dist output &nbsp;-&nbsp; by @ShreeBohara and **Claude Fable 5** in https://github.com/vuejs/pinia/issues/3168 [<samp>(37144)</samp>](https://github.com/vuejs/pinia/commit/37144871)
- **ssr**: Replace reactive Set/Map state on hydration instead of unioning it &nbsp;-&nbsp; by @winklemad in https://github.com/vuejs/pinia/issues/3162 [<samp>(5bdf2)</samp>](https://github.com/vuejs/pinia/commit/5bdf26c7)
- **types**: Avoid reserved .vue at the end of name &nbsp;-&nbsp; by @posva [<samp>(b0249)</samp>](https://github.com/vuejs/pinia/commit/b0249de0)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.2...v4.0.3)

#### v4.0.2 (2026-07-15)
*No significant changes*

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.1...v4.0.2)

#### v4.0.1 (2026-07-14)
### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Re-add missing types exports field &nbsp;-&nbsp; by @rijkvanzanten in https://github.com/vuejs/pinia/issues/3154 [<samp>(fb217)</samp>](https://github.com/vuejs/pinia/commit/fb217666)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.0...v4.0.1)

#### v4.0.0 (2026-07-14)
<p align="center">
  <a href="https://pinia.vuejs.org" target="_blank" rel="noopener noreferrer">
    <img width="180" src="https://pinia.vuejs.org/logo.svg" alt="Pinia logo">
  </a>
</p>

## Pinia 4

Pinia 4 contains only technically breaking changes: ESM only and upgrading `@vue/devtools-api` which now must be installed alongside pinia. It contains a major refactor of errors and dev warnings with [Nostics](https://nostics.dev). They will ensure detected problems are easier to fix, both by humans and by agents.

### &nbsp;&nbsp;&nbsp;🚀 Features

- Upgrade devtools-api to v8 &nbsp;-&nbsp; by @posva [<samp>(25572)</samp>](https://github.com/vuejs/pinia/commit/255723d7)
- Use nostics for better errors &nbsp;-&nbsp; by @posva [<samp>(f3522)</samp>](https://github.com/vuejs/pinia/commit/f3522434)
- Gracefully skip nullish values in storeToRefs &nbsp;-&nbsp; by @JSap0914 and @posva in https://github.com/vuejs/pinia/issues/3134 [<samp>(cac82)</samp>](https://github.com/vuejs/pinia/commit/cac82630)
- Diagnostic on invalid properties when doing storeToRefs &nbsp;-&nbsp; by @posva [<samp>(e7313)</samp>](https://github.com/vuejs/pinia/commit/e7313597)
- Diagnostic wrong values in plugins &nbsp;-&nbsp; by @posva [<samp>(29835)</samp>](https://github.com/vuejs/pinia/commit/29835d1f)
- Export piniaSymbol &nbsp;-&nbsp; by @cexoso in https://github.com/vuejs/pinia/issues/2973 [<samp>(d715b)</samp>](https://github.com/vuejs/pinia/commit/d715bda4)

### &nbsp;&nbsp;&nbsp;
… (truncated, see release page)

Full diff: https://github.com/vuejs/pinia/compare/v3.0.4...v4.0.3

## 2026-09-04 01:59:52

- `pinia` 4.0.3 → 3.0.4

### pinia 4.0.3 → 3.0.4

No matching GitHub releases found for the span — diff: https://github.com/vuejs/pinia/compare/v4.0.3...v3.0.4

## 2026-08-22 22:56:38

- `pinia` 4.0.2 → 4.0.3

### pinia 4.0.2 → 4.0.3

#### v4.0.3 (2026-08-12)
### &nbsp;&nbsp;&nbsp;🚀 Features

- **nuxt**: Declare Nuxt 5 compatibility &nbsp;-&nbsp; by @onmax in https://github.com/vuejs/pinia/issues/3166 [<samp>(a94de)</samp>](https://github.com/vuejs/pinia/commit/a94de275)
- **playground**: Update to @vue/repl v4 &nbsp;-&nbsp; by @posva in https://github.com/vuejs/pinia/issues/3163 [<samp>(b19f9)</samp>](https://github.com/vuejs/pinia/commit/b19f9ba8)

### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Guard __VUE_PROD_DEVTOOLS__ in dist output &nbsp;-&nbsp; by @ShreeBohara and **Claude Fable 5** in https://github.com/vuejs/pinia/issues/3168 [<samp>(37144)</samp>](https://github.com/vuejs/pinia/commit/37144871)
- **ssr**: Replace reactive Set/Map state on hydration instead of unioning it &nbsp;-&nbsp; by @winklemad in https://github.com/vuejs/pinia/issues/3162 [<samp>(5bdf2)</samp>](https://github.com/vuejs/pinia/commit/5bdf26c7)
- **types**: Avoid reserved .vue at the end of name &nbsp;-&nbsp; by @posva [<samp>(b0249)</samp>](https://github.com/vuejs/pinia/commit/b0249de0)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.2...v4.0.3)

Full diff: https://github.com/vuejs/pinia/compare/v4.0.2...v4.0.3

## 2026-08-22 14:25:13

- `pinia` 3.0.4 → 4.0.2

### pinia 3.0.4 → 4.0.2

#### v4.0.2 (2026-07-15)
*No significant changes*

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.1...v4.0.2)

#### v4.0.1 (2026-07-14)
### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Re-add missing types exports field &nbsp;-&nbsp; by @rijkvanzanten in https://github.com/vuejs/pinia/issues/3154 [<samp>(fb217)</samp>](https://github.com/vuejs/pinia/commit/fb217666)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.0...v4.0.1)

#### v4.0.0 (2026-07-14)
<p align="center">
  <a href="https://pinia.vuejs.org" target="_blank" rel="noopener noreferrer">
    <img width="180" src="https://pinia.vuejs.org/logo.svg" alt="Pinia logo">
  </a>
</p>

## Pinia 4

Pinia 4 contains only technically breaking changes: ESM only and upgrading `@vue/devtools-api` which now must be installed alongside pinia. It contains a major refactor of errors and dev warnings with [Nostics](https://nostics.dev). They will ensure detected problems are easier to fix, both by humans and by agents.

### &nbsp;&nbsp;&nbsp;🚀 Features

- Upgrade devtools-api to v8 &nbsp;-&nbsp; by @posva [<samp>(25572)</samp>](https://github.com/vuejs/pinia/commit/255723d7)
- Use nostics for better errors &nbsp;-&nbsp; by @posva [<samp>(f3522)</samp>](https://github.com/vuejs/pinia/commit/f3522434)
- Gracefully skip nullish values in storeToRefs &nbsp;-&nbsp; by @JSap0914 and @posva in https://github.com/vuejs/pinia/issues/3134 [<samp>(cac82)</samp>](https://github.com/vuejs/pinia/commit/cac82630)
- Diagnostic on invalid properties when doing storeToRefs &nbsp;-&nbsp; by @posva [<samp>(e7313)</samp>](https://github.com/vuejs/pinia/commit/e7313597)
- Diagnostic wrong values in plugins &nbsp;-&nbsp; by @posva [<samp>(29835)</samp>](https://github.com/vuejs/pinia/commit/29835d1f)
- Export piniaSymbol &nbsp;-&nbsp; by @cexoso in https://github.com/vuejs/pinia/issues/2973 [<samp>(d715b)</samp>](https://github.com/vuejs/pinia/commit/d715bda4)

### &nbsp;&nbsp;&nbsp;
… (truncated, see release page)

Full diff: https://github.com/vuejs/pinia/compare/v3.0.4...v4.0.2

## 2026-08-22 02:52:37

- `pinia` 4.0.2 → 3.0.4

### pinia 4.0.2 → 3.0.4

No matching GitHub releases found for the span — diff: https://github.com/vuejs/pinia/compare/v4.0.2...v3.0.4

## 2026-08-13 16:30:22

- `pinia` 4.0.2 installed, 4.0.3 available on npm

### pinia — 4.0.3 available (running 4.0.2)

#### v4.0.3 (2026-08-12)
### &nbsp;&nbsp;&nbsp;🚀 Features

- **nuxt**: Declare Nuxt 5 compatibility &nbsp;-&nbsp; by @onmax in https://github.com/vuejs/pinia/issues/3166 [<samp>(a94de)</samp>](https://github.com/vuejs/pinia/commit/a94de275)
- **playground**: Update to @vue/repl v4 &nbsp;-&nbsp; by @posva in https://github.com/vuejs/pinia/issues/3163 [<samp>(b19f9)</samp>](https://github.com/vuejs/pinia/commit/b19f9ba8)

### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Guard __VUE_PROD_DEVTOOLS__ in dist output &nbsp;-&nbsp; by @ShreeBohara and **Claude Fable 5** in https://github.com/vuejs/pinia/issues/3168 [<samp>(37144)</samp>](https://github.com/vuejs/pinia/commit/37144871)
- **ssr**: Replace reactive Set/Map state on hydration instead of unioning it &nbsp;-&nbsp; by @winklemad in https://github.com/vuejs/pinia/issues/3162 [<samp>(5bdf2)</samp>](https://github.com/vuejs/pinia/commit/5bdf26c7)
- **types**: Avoid reserved .vue at the end of name &nbsp;-&nbsp; by @posva [<samp>(b0249)</samp>](https://github.com/vuejs/pinia/commit/b0249de0)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.2...v4.0.3)

Full diff: https://github.com/vuejs/pinia/compare/v4.0.2...v4.0.3

## 2026-07-31 07:47:21

- `pinia` 3.0.4 → 4.0.2

### pinia 3.0.4 → 4.0.2

#### v4.0.2 (2026-07-15)
*No significant changes*

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.1...v4.0.2)

#### v4.0.1 (2026-07-14)
### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Re-add missing types exports field &nbsp;-&nbsp; by @rijkvanzanten in https://github.com/vuejs/pinia/issues/3154 [<samp>(fb217)</samp>](https://github.com/vuejs/pinia/commit/fb217666)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.0...v4.0.1)

#### v4.0.0 (2026-07-14)
<p align="center">
  <a href="https://pinia.vuejs.org" target="_blank" rel="noopener noreferrer">
    <img width="180" src="https://pinia.vuejs.org/logo.svg" alt="Pinia logo">
  </a>
</p>

## Pinia 4

Pinia 4 contains only technically breaking changes: ESM only and upgrading `@vue/devtools-api` which now must be installed alongside pinia. It contains a major refactor of errors and dev warnings with [Nostics](https://nostics.dev). They will ensure detected problems are easier to fix, both by humans and by agents.

### &nbsp;&nbsp;&nbsp;🚀 Features

- Upgrade devtools-api to v8 &nbsp;-&nbsp; by @posva [<samp>(25572)</samp>](https://github.com/vuejs/pinia/commit/255723d7)
- Use nostics for better errors &nbsp;-&nbsp; by @posva [<samp>(f3522)</samp>](https://github.com/vuejs/pinia/commit/f3522434)
- Gracefully skip nullish values in storeToRefs &nbsp;-&nbsp; by @JSap0914 and @posva in https://github.com/vuejs/pinia/issues/3134 [<samp>(cac82)</samp>](https://github.com/vuejs/pinia/commit/cac82630)
- Diagnostic on invalid properties when doing storeToRefs &nbsp;-&nbsp; by @posva [<samp>(e7313)</samp>](https://github.com/vuejs/pinia/commit/e7313597)
- Diagnostic wrong values in plugins &nbsp;-&nbsp; by @posva [<samp>(29835)</samp>](https://github.com/vuejs/pinia/commit/29835d1f)
- Export piniaSymbol &nbsp;-&nbsp; by @cexoso in https://github.com/vuejs/pinia/issues/2973 [<samp>(d715b)</samp>](https://github.com/vuejs/pinia/commit/d715bda4)

### &nbsp;&nbsp;&nbsp;
… (truncated, see release page)

Full diff: https://github.com/vuejs/pinia/compare/v3.0.4...v4.0.2

## 2026-07-31 06:06:43

- `pinia` 4.0.2 → 3.0.4

### pinia 4.0.2 → 3.0.4

No matching GitHub releases found for the span — diff: https://github.com/vuejs/pinia/compare/v4.0.2...v3.0.4

## 2026-07-25 02:06:10

- `pinia` 3.0.4 → 4.0.2

### pinia 3.0.4 → 4.0.2

#### v4.0.2 (2026-07-15)
*No significant changes*

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.1...v4.0.2)

#### v4.0.1 (2026-07-14)
### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Re-add missing types exports field &nbsp;-&nbsp; by @rijkvanzanten in https://github.com/vuejs/pinia/issues/3154 [<samp>(fb217)</samp>](https://github.com/vuejs/pinia/commit/fb217666)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.0...v4.0.1)

#### v4.0.0 (2026-07-14)
<p align="center">
  <a href="https://pinia.vuejs.org" target="_blank" rel="noopener noreferrer">
    <img width="180" src="https://pinia.vuejs.org/logo.svg" alt="Pinia logo">
  </a>
</p>

## Pinia 4

Pinia 4 contains only technically breaking changes: ESM only and upgrading `@vue/devtools-api` which now must be installed alongside pinia. It contains a major refactor of errors and dev warnings with [Nostics](https://nostics.dev). They will ensure detected problems are easier to fix, both by humans and by agents.

### &nbsp;&nbsp;&nbsp;🚀 Features

- Upgrade devtools-api to v8 &nbsp;-&nbsp; by @posva [<samp>(25572)</samp>](https://github.com/vuejs/pinia/commit/255723d7)
- Use nostics for better errors &nbsp;-&nbsp; by @posva [<samp>(f3522)</samp>](https://github.com/vuejs/pinia/commit/f3522434)
- Gracefully skip nullish values in storeToRefs &nbsp;-&nbsp; by @JSap0914 and @posva in https://github.com/vuejs/pinia/issues/3134 [<samp>(cac82)</samp>](https://github.com/vuejs/pinia/commit/cac82630)
- Diagnostic on invalid properties when doing storeToRefs &nbsp;-&nbsp; by @posva [<samp>(e7313)</samp>](https://github.com/vuejs/pinia/commit/e7313597)
- Diagnostic wrong values in plugins &nbsp;-&nbsp; by @posva [<samp>(29835)</samp>](https://github.com/vuejs/pinia/commit/29835d1f)
- Export piniaSymbol &nbsp;-&nbsp; by @cexoso in https://github.com/vuejs/pinia/issues/2973 [<samp>(d715b)</samp>](https://github.com/vuejs/pinia/commit/d715bda4)

### &nbsp;&nbsp;&nbsp;
… (truncated, see release page)

Full diff: https://github.com/vuejs/pinia/compare/v3.0.4...v4.0.2

## 2026-07-25 01:18:12

- `pinia` 4.0.2 → 3.0.4

### pinia 4.0.2 → 3.0.4

No matching GitHub releases found for the span — diff: https://github.com/vuejs/pinia/compare/v4.0.2...v3.0.4

## 2026-07-21 01:03:08

- `pinia` 3.0.4 → 4.0.2

### pinia 3.0.4 → 4.0.2

#### v4.0.2 (2026-07-15)
*No significant changes*

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.1...v4.0.2)

#### v4.0.1 (2026-07-14)
### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Re-add missing types exports field &nbsp;-&nbsp; by @rijkvanzanten in https://github.com/vuejs/pinia/issues/3154 [<samp>(fb217)</samp>](https://github.com/vuejs/pinia/commit/fb217666)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.0...v4.0.1)

#### v4.0.0 (2026-07-14)
<p align="center">
  <a href="https://pinia.vuejs.org" target="_blank" rel="noopener noreferrer">
    <img width="180" src="https://pinia.vuejs.org/logo.svg" alt="Pinia logo">
  </a>
</p>

## Pinia 4

Pinia 4 contains only technically breaking changes: ESM only and upgrading `@vue/devtools-api` which now must be installed alongside pinia. It contains a major refactor of errors and dev warnings with [Nostics](https://nostics.dev). They will ensure detected problems are easier to fix, both by humans and by agents.

### &nbsp;&nbsp;&nbsp;🚀 Features

- Upgrade devtools-api to v8 &nbsp;-&nbsp; by @posva [<samp>(25572)</samp>](https://github.com/vuejs/pinia/commit/255723d7)
- Use nostics for better errors &nbsp;-&nbsp; by @posva [<samp>(f3522)</samp>](https://github.com/vuejs/pinia/commit/f3522434)
- Gracefully skip nullish values in storeToRefs &nbsp;-&nbsp; by @JSap0914 and @posva in https://github.com/vuejs/pinia/issues/3134 [<samp>(cac82)</samp>](https://github.com/vuejs/pinia/commit/cac82630)
- Diagnostic on invalid properties when doing storeToRefs &nbsp;-&nbsp; by @posva [<samp>(e7313)</samp>](https://github.com/vuejs/pinia/commit/e7313597)
- Diagnostic wrong values in plugins &nbsp;-&nbsp; by @posva [<samp>(29835)</samp>](https://github.com/vuejs/pinia/commit/29835d1f)
- Export piniaSymbol &nbsp;-&nbsp; by @cexoso in https://github.com/vuejs/pinia/issues/2973 [<samp>(d715b)</samp>](https://github.com/vuejs/pinia/commit/d715bda4)

### &nbsp;&nbsp;&nbsp;
… (truncated, see release page)

Full diff: https://github.com/vuejs/pinia/compare/v3.0.4...v4.0.2

## 2026-07-16 00:54:24

- `pinia` 3.0.4 installed, 4.0.2 available on npm

### pinia — 4.0.2 available (running 3.0.4)

#### v4.0.2 (2026-07-15)
*No significant changes*

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.1...v4.0.2)

#### v4.0.1 (2026-07-14)
### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Re-add missing types exports field &nbsp;-&nbsp; by @rijkvanzanten in https://github.com/vuejs/pinia/issues/3154 [<samp>(fb217)</samp>](https://github.com/vuejs/pinia/commit/fb217666)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.0...v4.0.1)

#### v4.0.0 (2026-07-14)
<p align="center">
  <a href="https://pinia.vuejs.org" target="_blank" rel="noopener noreferrer">
    <img width="180" src="https://pinia.vuejs.org/logo.svg" alt="Pinia logo">
  </a>
</p>

## Pinia 4

Pinia 4 contains only technically breaking changes: ESM only and upgrading `@vue/devtools-api` which now must be installed alongside pinia. It contains a major refactor of errors and dev warnings with [Nostics](https://nostics.dev). They will ensure detected problems are easier to fix, both by humans and by agents.

### &nbsp;&nbsp;&nbsp;🚀 Features

- Upgrade devtools-api to v8 &nbsp;-&nbsp; by @posva [<samp>(25572)</samp>](https://github.com/vuejs/pinia/commit/255723d7)
- Use nostics for better errors &nbsp;-&nbsp; by @posva [<samp>(f3522)</samp>](https://github.com/vuejs/pinia/commit/f3522434)
- Gracefully skip nullish values in storeToRefs &nbsp;-&nbsp; by @JSap0914 and @posva in https://github.com/vuejs/pinia/issues/3134 [<samp>(cac82)</samp>](https://github.com/vuejs/pinia/commit/cac82630)
- Diagnostic on invalid properties when doing storeToRefs &nbsp;-&nbsp; by @posva [<samp>(e7313)</samp>](https://github.com/vuejs/pinia/commit/e7313597)
- Diagnostic wrong values in plugins &nbsp;-&nbsp; by @posva [<samp>(29835)</samp>](https://github.com/vuejs/pinia/commit/29835d1f)
- Export piniaSymbol &nbsp;-&nbsp; by @cexoso in https://github.com/vuejs/pinia/issues/2973 [<samp>(d715b)</samp>](https://github.com/vuejs/pinia/commit/d715bda4)

### &nbsp;&nbsp;&nbsp;
… (truncated, see release page)

Full diff: https://github.com/vuejs/pinia/compare/v3.0.4...v4.0.2

## 2026-07-15 00:56:44

- `pinia` 3.0.4 installed, 4.0.1 available on npm

### pinia — 4.0.1 available (running 3.0.4)

#### v4.0.1 (2026-07-14)
### &nbsp;&nbsp;&nbsp;🐞 Bug Fixes

- Re-add missing types exports field &nbsp;-&nbsp; by @rijkvanzanten in https://github.com/vuejs/pinia/issues/3154 [<samp>(fb217)</samp>](https://github.com/vuejs/pinia/commit/fb217666)

##### &nbsp;&nbsp;&nbsp;&nbsp;[View changes on GitHub](https://github.com/vuejs/pinia/compare/v4.0.0...v4.0.1)

#### v4.0.0 (2026-07-14)
<p align="center">
  <a href="https://pinia.vuejs.org" target="_blank" rel="noopener noreferrer">
    <img width="180" src="https://pinia.vuejs.org/logo.svg" alt="Pinia logo">
  </a>
</p>

## Pinia 4

Pinia 4 contains only technically breaking changes: ESM only and upgrading `@vue/devtools-api` which now must be installed alongside pinia. It contains a major refactor of errors and dev warnings with [Nostics](https://nostics.dev). They will ensure detected problems are easier to fix, both by humans and by agents.

### &nbsp;&nbsp;&nbsp;🚀 Features

- Upgrade devtools-api to v8 &nbsp;-&nbsp; by @posva [<samp>(25572)</samp>](https://github.com/vuejs/pinia/commit/255723d7)
- Use nostics for better errors &nbsp;-&nbsp; by @posva [<samp>(f3522)</samp>](https://github.com/vuejs/pinia/commit/f3522434)
- Gracefully skip nullish values in storeToRefs &nbsp;-&nbsp; by @JSap0914 and @posva in https://github.com/vuejs/pinia/issues/3134 [<samp>(cac82)</samp>](https://github.com/vuejs/pinia/commit/cac82630)
- Diagnostic on invalid properties when doing storeToRefs &nbsp;-&nbsp; by @posva [<samp>(e7313)</samp>](https://github.com/vuejs/pinia/commit/e7313597)
- Diagnostic wrong values in plugins &nbsp;-&nbsp; by @posva [<samp>(29835)</samp>](https://github.com/vuejs/pinia/commit/29835d1f)
- Export piniaSymbol &nbsp;-&nbsp; by @cexoso in https://github.com/vuejs/pinia/issues/2973 [<samp>(d715b)</samp>](https://github.com/vuejs/pinia/commit/d715bda4)

### &nbsp;&nbsp;&nbsp;
… (truncated, see release page)

Full diff: https://github.com/vuejs/pinia/compare/v3.0.4...v4.0.1

## 2026-06-11 02:51:04

- `pinia` 3.0.4 (baseline)

