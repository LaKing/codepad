# Dependency changelog — pad

<!-- @generated dependency-drift — maintained by the Vue build pipeline (ß.run.npm.drift), newest entry first. Records the module's installed frontend package versions; on drift the publisher's release notes are appended so upgrades are reviewed, not discovered. -->

## 2026-09-04 01:59:52

- `marked` 18.0.5 installed, 18.0.11 available on npm

### marked — 18.0.11 available (running 18.0.5)

#### v18.0.11 (2026-08-24)
## [18.0.11](https://github.com/markedjs/marked/compare/v18.0.10...v18.0.11) (2026-08-24)

### Bug Fixes

* do not nest a link inside a link ([#4051](https://github.com/markedjs/marked/issues/4051)) ([e250e31](https://github.com/markedjs/marked/commit/e250e31f3e1de80e41baf6f83ac8d3123d1e114f))
* inlineTokens rebuilds the reflink-mask preamble per call ([#4040](https://github.com/markedjs/marked/issues/4040)) ([0653c24](https://github.com/markedjs/marked/commit/0653c24b59edfe03e327cbb68ea8318cd0b93641))
* keep emphasis in the text of a rejected reference link ([#4059](https://github.com/markedjs/marked/issues/4059)) ([b699db3](https://github.com/markedjs/marked/commit/b699db3c6de018ccdbf93ac28b0f0677c627c576))

#### v18.0.10 (2026-08-18)
## [18.0.10](https://github.com/markedjs/marked/compare/v18.0.9...v18.0.10) (2026-08-18)

### Bug Fixes

* keep the em/strong mask the same length as the source ([#4044](https://github.com/markedjs/marked/issues/4044)) ([681373c](https://github.com/markedjs/marked/commit/681373ccc058b5dc93c1f63291d755d7d714c2fa))
* parse EOF backtick fences after paragraphs ([#4039](https://github.com/markedjs/marked/issues/4039)) ([81bd750](https://github.com/markedjs/marked/commit/81bd7505338f83ad118401f53ab6b0e86b8d895f))
* place task checkboxes after list loose is finalized ([#4046](https://github.com/markedjs/marked/issues/4046)) ([b8cf7dc](https://github.com/markedjs/marked/commit/b8cf7dc5929331d3014555babc33bcda0dae4999)), closes [#4045](https://github.com/markedjs/marked/issues/4045)

#### v18.0.9 (2026-08-04)
## [18.0.9](https://github.com/markedjs/marked/compare/v18.0.8...v18.0.9) (2026-08-04)

### Bug Fixes

* an unmatched strong run before emphasis stays literal ([#4008](https://github.com/markedjs/marked/issues/4008)) ([e8544e6](https://github.com/markedjs/marked/commit/e8544e6a6702125f4ea3f74eb81c90a2f8203c38))
* Fix spurious deeper nesting in a blockquote continuation ([#4030](https://github.com/markedjs/marked/issues/4030)) ([452f1ed](https://github.com/markedjs/marked/commit/452f1ed6a7429e05f00d788bcd9867440d7dc750))
* pedantic **foo:** and **"word"** emphasis parsing ([#3999](https://github.com/markedjs/marked/issues/3999)) ([823093f](https://github.com/markedjs/marked/commit/823093f3d4a70be748eed48d0d0475836cebdedb))

#### v18.0.8 (2026-08-04)
## [18.0.8](https://github.com/markedjs/marked/compare/v18.0.7...v18.0.8) (2026-08-04)

### Bug Fixes

* fall back to default checkbox renderer when extension returns false ([#4023](https://github.com/markedjs/marked/issues/4023)) ([e1b6139](https://github.com/markedjs/marked/commit/e1b6139fec38345460f0df901723d8cdbade4fbf))

#### v18.0.7 (2026-07-21)
## [18.0.7](https://github.com/markedjs/marked/compare/v18.0.6...v18.0.7) (2026-07-21)

### Bug Fixes

* Avoid O(n^2) backtracking in HTML block close and tilde interrupt regexes ([#4014](https://github.com/markedjs/marked/issues/4014)) ([f945fc5](https://github.com/markedjs/marked/commit/f945fc5e106c9bbeac833c60edc543aa5ab3222c)), closes [#3991](https://github.com/markedjs/marked/issues/3991)
* Avoid O(n^2) masked source rebuild in inline tokenizer ([#4017](https://github.com/markedjs/marked/issues/4017)) ([9154f8f](https://github.com/markedjs/marked/commit/9154f8f3cb2fa136d85b61e1eacc4ef381a3b629))
* keep empty list after blockquote as a sibling block ([#4004](https://github.com/markedjs/marked/issues/4004)) ([3f144a0](https://github.com/markedjs/marked/commit/3f144a0e93b515877d5f55b92039d87eea9a6b04))
* preserve code spans adjacent to tildes ([#4012](https://github.com/markedjs/marked/issues/4012)) ([0de7188](https://github.com/markedjs/marked/commit/0de7188bf1f30511490c961d53865390e7ede956))
* Recognize setext headings whose first line starts with # ([#4015](https://github.com/markedjs/marked/issues/4015)) ([f056437](https://github.com/markedjs/marked/commit/f056437b389407ab3a29fe9cb61a989f043edb3e)), closes [#1](https://github.com/markedjs/marked/issues/1)
* treat a line of only tabs as a blank line between paragraphs ([#4007](https://github.com/markedjs/marked/issues/4007)) ([bc2f121](https://github.com/markedjs/marked/commit/bc2f121456d152fafd7d2cbd2c21b273ca4c6862))

Full diff: https://github.com/markedjs/marked/compare/v18.0.5...v18.0.11

## 2026-08-22 02:52:37

- `marked` 18.0.5 installed, 18.0.10 available on npm
- `dompurify` 3.4.11 installed, 3.4.14 available on npm

### marked — 18.0.10 available (running 18.0.5)

#### v18.0.10 (2026-08-18)
## [18.0.10](https://github.com/markedjs/marked/compare/v18.0.9...v18.0.10) (2026-08-18)

### Bug Fixes

* keep the em/strong mask the same length as the source ([#4044](https://github.com/markedjs/marked/issues/4044)) ([681373c](https://github.com/markedjs/marked/commit/681373ccc058b5dc93c1f63291d755d7d714c2fa))
* parse EOF backtick fences after paragraphs ([#4039](https://github.com/markedjs/marked/issues/4039)) ([81bd750](https://github.com/markedjs/marked/commit/81bd7505338f83ad118401f53ab6b0e86b8d895f))
* place task checkboxes after list loose is finalized ([#4046](https://github.com/markedjs/marked/issues/4046)) ([b8cf7dc](https://github.com/markedjs/marked/commit/b8cf7dc5929331d3014555babc33bcda0dae4999)), closes [#4045](https://github.com/markedjs/marked/issues/4045)

#### v18.0.9 (2026-08-04)
## [18.0.9](https://github.com/markedjs/marked/compare/v18.0.8...v18.0.9) (2026-08-04)

### Bug Fixes

* an unmatched strong run before emphasis stays literal ([#4008](https://github.com/markedjs/marked/issues/4008)) ([e8544e6](https://github.com/markedjs/marked/commit/e8544e6a6702125f4ea3f74eb81c90a2f8203c38))
* Fix spurious deeper nesting in a blockquote continuation ([#4030](https://github.com/markedjs/marked/issues/4030)) ([452f1ed](https://github.com/markedjs/marked/commit/452f1ed6a7429e05f00d788bcd9867440d7dc750))
* pedantic **foo:** and **"word"** emphasis parsing ([#3999](https://github.com/markedjs/marked/issues/3999)) ([823093f](https://github.com/markedjs/marked/commit/823093f3d4a70be748eed48d0d0475836cebdedb))

#### v18.0.8 (2026-08-04)
## [18.0.8](https://github.com/markedjs/marked/compare/v18.0.7...v18.0.8) (2026-08-04)

### Bug Fixes

* fall back to default checkbox renderer when extension returns false ([#4023](https://github.com/markedjs/marked/issues/4023)) ([e1b6139](https://github.com/markedjs/marked/commit/e1b6139fec38345460f0df901723d8cdbade4fbf))

#### v18.0.7 (2026-07-21)
## [18.0.7](https://github.com/markedjs/marked/compare/v18.0.6...v18.0.7) (2026-07-21)

### Bug Fixes

* Avoid O(n^2) backtracking in HTML block close and tilde interrupt regexes ([#4014](https://github.com/markedjs/marked/issues/4014)) ([f945fc5](https://github.com/markedjs/marked/commit/f945fc5e106c9bbeac833c60edc543aa5ab3222c)), closes [#3991](https://github.com/markedjs/marked/issues/3991)
* Avoid O(n^2) masked source rebuild in inline tokenizer ([#4017](https://github.com/markedjs/marked/issues/4017)) ([9154f8f](https://github.com/markedjs/marked/commit/9154f8f3cb2fa136d85b61e1eacc4ef381a3b629))
* keep empty list after blockquote as a sibling block ([#4004](https://github.com/markedjs/marked/issues/4004)) ([3f144a0](https://github.com/markedjs/marked/commit/3f144a0e93b515877d5f55b92039d87eea9a6b04))
* preserve code spans adjacent to tildes ([#4012](https://github.com/markedjs/marked/issues/4012)) ([0de7188](https://github.com/markedjs/marked/commit/0de7188bf1f30511490c961d53865390e7ede956))
* Recognize setext headings whose first line starts with # ([#4015](https://github.com/markedjs/marked/issues/4015)) ([f056437](https://github.com/markedjs/marked/commit/f056437b389407ab3a29fe9cb61a989f043edb3e)), closes [#1](https://github.com/markedjs/marked/issues/1)
* treat a line of only tabs as a blank line between paragraphs ([#4007](https://github.com/markedjs/marked/issues/4007)) ([bc2f121](https://github.com/markedjs/marked/commit/bc2f121456d152fafd7d2cbd2c21b273ca4c6862))

#### v18.0.6 (2026-07-09)
## [18.0.6](https://github.com/markedjs/marked/compare/v18.0.5...v18.0.6) (2026-07-09)

### Bug Fixes

* Avoid O(n^2) backtracking in inline link href regex ([#4013](https://github.com/markedjs/marked/issues/4013)) ([a009808](https://github.com/markedjs/marked/commit/a0098085f4ff80392cc5221ed803083d3b576904))
* Fix ordered lists after blockquotes ([#4003](https://github.com/markedjs/marked/issues/4003)) ([33928d0](https://github.com/markedjs/marked/commit/33928d06634570d44c3426f4f48615f4c0a30b11))
* keep trailing text on HTML block close line for PI, declarations, and CDATA ([#3991](https://github.com/markedjs/marked/issues/3991)) ([bbb84c8](https://github.com/markedjs/marked/commit/bbb84c88cf3a187c93fbc8966002164d229eba62))

Full diff: https://github.com/markedjs/marked/compare/v18.0.5...v18.0.10
### dompurify — 3.4.14 available (running 3.4.11)

#### 3.4.14 (2026-08-19)
- Fixed an issue with possible bypasses when risky tags are allow-listed, thanks @AlirezaRouhbakhsh
- Fixed a couple of edge cases with mixed document contexts, thanks @fishjojo1
- Added the SVG `pointer-events` and `vector-effect` presentation attributes to the allow-list, thanks @Jaybhade
- Conducted another refactoring run, removed dead branches and duplicated logic, flattened attribute validation
- Updated the documentation in several spots, README, wiki, etc., thanks @Akokonunes
- Updated several development dependencies and CI workflow actions

#### 3.4.13 (2026-08-03)
* Fixed an issue with hook removal during `IN_PLACE` sanitization, thanks @koyokr
* Fixed an issue with hooks potentially bypassing the clone guard, thanks @AkshayjainG
* Fixed an issue with DOM clobbering via `ownerDocument` during `IN_PLACE`, thanks @AkshayjainG
* Bumped several dependencies where possible

#### 3.4.12 (2026-07-11)
* Fixed an issue where a hook would not get called for custom elements, thanks @Rikuxx0
* Hardened the handling of hooks removing elements, @mkrause-bee360
* Added support for a few new SVG attributes, thanks @cbn-falias & @Develop-KIM
* Hardened the handling of declarative partial updates
* Updated the documentation is several spots, README, wiki, etc.
* Bumped several dependencies where possible

Full diff: https://github.com/cure53/DOMPurify/compare/v3.4.11...v3.4.14

## 2026-07-25 01:18:12

- `marked` 18.0.5 installed, 18.0.7 available on npm
- `dompurify` 3.4.11 installed, 3.4.12 available on npm

### marked — 18.0.7 available (running 18.0.5)

#### v18.0.7 (2026-07-21)
## [18.0.7](https://github.com/markedjs/marked/compare/v18.0.6...v18.0.7) (2026-07-21)

### Bug Fixes

* Avoid O(n^2) backtracking in HTML block close and tilde interrupt regexes ([#4014](https://github.com/markedjs/marked/issues/4014)) ([f945fc5](https://github.com/markedjs/marked/commit/f945fc5e106c9bbeac833c60edc543aa5ab3222c)), closes [#3991](https://github.com/markedjs/marked/issues/3991)
* Avoid O(n^2) masked source rebuild in inline tokenizer ([#4017](https://github.com/markedjs/marked/issues/4017)) ([9154f8f](https://github.com/markedjs/marked/commit/9154f8f3cb2fa136d85b61e1eacc4ef381a3b629))
* keep empty list after blockquote as a sibling block ([#4004](https://github.com/markedjs/marked/issues/4004)) ([3f144a0](https://github.com/markedjs/marked/commit/3f144a0e93b515877d5f55b92039d87eea9a6b04))
* preserve code spans adjacent to tildes ([#4012](https://github.com/markedjs/marked/issues/4012)) ([0de7188](https://github.com/markedjs/marked/commit/0de7188bf1f30511490c961d53865390e7ede956))
* Recognize setext headings whose first line starts with # ([#4015](https://github.com/markedjs/marked/issues/4015)) ([f056437](https://github.com/markedjs/marked/commit/f056437b389407ab3a29fe9cb61a989f043edb3e)), closes [#1](https://github.com/markedjs/marked/issues/1)
* treat a line of only tabs as a blank line between paragraphs ([#4007](https://github.com/markedjs/marked/issues/4007)) ([bc2f121](https://github.com/markedjs/marked/commit/bc2f121456d152fafd7d2cbd2c21b273ca4c6862))

#### v18.0.6 (2026-07-09)
## [18.0.6](https://github.com/markedjs/marked/compare/v18.0.5...v18.0.6) (2026-07-09)

### Bug Fixes

* Avoid O(n^2) backtracking in inline link href regex ([#4013](https://github.com/markedjs/marked/issues/4013)) ([a009808](https://github.com/markedjs/marked/commit/a0098085f4ff80392cc5221ed803083d3b576904))
* Fix ordered lists after blockquotes ([#4003](https://github.com/markedjs/marked/issues/4003)) ([33928d0](https://github.com/markedjs/marked/commit/33928d06634570d44c3426f4f48615f4c0a30b11))
* keep trailing text on HTML block close line for PI, declarations, and CDATA ([#3991](https://github.com/markedjs/marked/issues/3991)) ([bbb84c8](https://github.com/markedjs/marked/commit/bbb84c88cf3a187c93fbc8966002164d229eba62))

Full diff: https://github.com/markedjs/marked/compare/v18.0.5...v18.0.7
### dompurify — 3.4.12 available (running 3.4.11)

#### 3.4.12 (2026-07-11)
* Fixed an issue where a hook would not get called for custom elements, thanks @Rikuxx0
* Hardened the handling of hooks removing elements, @mkrause-bee360
* Added support for a few new SVG attributes, thanks @cbn-falias & @Develop-KIM
* Hardened the handling of declarative partial updates
* Updated the documentation is several spots, README, wiki, etc.
* Bumped several dependencies where possible

Full diff: https://github.com/cure53/DOMPurify/compare/v3.4.11...v3.4.12

## 2026-07-08 02:47:52

- `marked` 18.0.5 (baseline)
- `dompurify` 3.4.11 (baseline)

