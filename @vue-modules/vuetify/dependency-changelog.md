# Dependency changelog — vuetify

<!-- @generated dependency-drift — maintained by the Vue build pipeline (ß.run.npm.drift), newest entry first. Records the module's installed frontend package versions; on drift the publisher's release notes are appended so upgrades are reviewed, not discovered. -->

## 2026-09-06 23:32:33

- `vuetify` 4.1.4 → 4.2.0

### vuetify 4.1.4 → 4.2.0

#### v4.2.0 (2026-09-02)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds are running low. The team needed to scale down and is barely able to compensate the contributors for their work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

<h1 id="release-introduction" class="text-h4">v4.2.0 (Crusader)</h1>

<h2 id="component-promotions">🏅 Features promotions</h2>

The following components have been promoted to the core framework from labs:

* [rules](https://vuetifyjs.com/en/features/rules/)

<h2 id="release-notes">💯 Release notes</h2>

### :rocket: Features

* **inputs:** add open-on-focus to inputs with VMenu ([#23126](https://github.com/vuetifyjs/vuetify/issues/23126)) ([44e789f](https://github.com/vuetifyjs/vuetify/commit/44e789f18899a4f906460a83bdc766d478d14209)), closes [#22934](https://github.com/vuetifyjs/vuetify/issues/22934)
* **rules:** promote from labs ([2871f71](https://github.com/vuetifyjs/vuetify/commit/2871f71d9089d86240959d5cf05a3bbe8e127b1c))
* **util:** consume @vuetify/v0 utilities in core ([#23039](https://github.com/vuetifyjs/vuetify/issues/23039)) ([94b72d5](https://github.com/vuetifyjs/vuetify/commit/94b72d5e5f
… (truncated, see release page)

#### v4.1.13 (2026-09-02)
### :wrench: Bug Fixes

* **VCalendar:** show border for outside days when calendar has events ([#22617](https://github.com/vuetifyjs/vuetify/issues/22617)) ([7f0ab91](https://github.com/vuetifyjs/vuetify/commit/7f0ab9156fd69893cbe4698576ec63c97e3534c8)), closes [#22516](https://github.com/vuetifyjs/vuetify/issues/22516)
* **VMenu:** focus selected item when opening with arrow keys ([d65e89e](https://github.com/vuetifyjs/vuetify/commit/d65e89e3131167a56874ac211df1a22f1ee3e1db)), closes [#23157](https://github.com/vuetifyjs/vuetify/issues/23157)

### :microscope: Code Refactoring

* **styles:** replace map-deep-get with builtin map.get ([dc2245e](https://github.com/vuetifyjs/vuetify/commit/dc2245e625f20cbc8c19e6b122b10325c4f8d6bb))

#### v4.2.0-beta.0 (2026-08-27)
### :rocket: Features

* **inputs:** add open-on-focus to inputs with VMenu ([#23126](https://github.com/vuetifyjs/vuetify/issues/23126)) ([44e789f](https://github.com/vuetifyjs/vuetify/commit/44e789f18899a4f906460a83bdc766d478d14209)), closes [#22934](https://github.com/vuetifyjs/vuetify/issues/22934)
* **rules:** promote from labs ([2871f71](https://github.com/vuetifyjs/vuetify/commit/2871f71d9089d86240959d5cf05a3bbe8e127b1c))
* **util:** consume @vuetify/v0 utilities in core ([#23039](https://github.com/vuetifyjs/vuetify/issues/23039)) ([94b72d5](https://github.com/vuetifyjs/vuetify/commit/94b72d5e5ffe644cfb41cc21b38811e353a72146))
* **VAutocomplete,VCombobox:** add `close-on-input-click` prop ([#23023](https://github.com/vuetifyjs/vuetify/issues/23023)) ([5dfeb32](https://github.com/vuetifyjs/vuetify/commit/5dfeb32d791371d138b89e07c627fc373d7704c8)), closes [#23021](https://github.com/vuetifyjs/vuetify/issues/23021)
* **VBtnGroup:** add `size` prop to align with standalone buttons ([9b46baa](https://github.com/vuetifyjs/vuetify/commit/9b46baabff7a82ee61cedbe1a311287ac220f90e)), closes [#16054](https://github.com/vuetifyjs/vuetify/issues/16054)
* **VCombobox:** add `trim-values` prop ([#22895](https://github.com/vuetifyjs/vuetify/issues/22895)) ([2614f43](https://github.com/vuetifyjs/vuetify/commit/2614f431e532c928129ee49055e0e2455358d037)), closes [#14874](https://github.com/vuetifyjs/vuetify/issues/14874)
* **VDateInput:** auto-fill separators while typing ([#230
… (truncated, see release page)

#### v4.1.12 (2026-08-26)
### :wrench: Bug Fixes

* **locale:** update translation keys for Arabic ([f61c453](https://github.com/vuetifyjs/vuetify/commit/f61c453c9d2e11ba46aae46eb64acbfa08b08f4b))
* **locale:** correct mistranslations and russianisms in uk.ts ([#23139](https://github.com/vuetifyjs/vuetify/issues/23139)) ([f40d0d6](https://github.com/vuetifyjs/vuetify/commit/f40d0d616aeab70f2b183554a3d244841b879371))
* **VOtpInput:** update translations for aria-label ([8912406](https://github.com/vuetifyjs/vuetify/commit/89124068a4ca75037a02151b0a80935d005bd55d))
* **VOverlay:** use the resolved position to align with new target ([63cccbb](https://github.com/vuetifyjs/vuetify/commit/63cccbb755b4e6c86d0cc4cf4d54616b4e98dc39)), closes [#23138](https://github.com/vuetifyjs/vuetify/issues/23138)
* **VProgressLinear:** apply round-bar with reverse and buffer ([55fed01](https://github.com/vuetifyjs/vuetify/commit/55fed01446366cc1631af929398dbc5ce7b950f4)), closes [#23143](https://github.com/vuetifyjs/vuetify/issues/23143)

#### v4.1.11 (2026-08-19)
### :wrench: Bug Fixes

* **useLink:** prevent flash for every `to` component on page refresh ([#23131](https://github.com/vuetifyjs/vuetify/issues/23131)) ([7bce68d](https://github.com/vuetifyjs/vuetify/commit/7bce68d1b752717e5c9d2217931f45271a7eb8a7))
* **VRow:** restore `dense` to 8px gutter ([ea6c628](https://github.com/vuetifyjs/vuetify/commit/ea6c628d6497a69b982fb6398318b3ac93c6ea6a))
* **VVirtualScroll:** dividers skewing virtual offsets estimation ([cb60a1f](https://github.com/vuetifyjs/vuetify/commit/cb60a1f6dcc4b77cc155bba1337619a0b3aaf78c))
* **VVirtualScroll:** scrollToIndex retries locking manual scroll ([f1cf0b0](https://github.com/vuetifyjs/vuetify/commit/f1cf0b025cd6ae38952e7d370c49ed0a09a5e197)), closes [#23133](https://github.com/vuetifyjs/vuetify/issues/23133)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.4...v4.2.0

## 2026-09-06 07:54:38

- `vuetify` 4.1.11 → 4.1.4

### vuetify 4.1.11 → 4.1.4

No matching GitHub releases found for the span — diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.11...v4.1.4

## 2026-09-06 07:27:50

- `vuetify` 4.1.4 → 4.1.11

### vuetify 4.1.4 → 4.1.11

#### v4.1.11 (2026-08-19)
### :wrench: Bug Fixes

* **useLink:** prevent flash for every `to` component on page refresh ([#23131](https://github.com/vuetifyjs/vuetify/issues/23131)) ([7bce68d](https://github.com/vuetifyjs/vuetify/commit/7bce68d1b752717e5c9d2217931f45271a7eb8a7))
* **VRow:** restore `dense` to 8px gutter ([ea6c628](https://github.com/vuetifyjs/vuetify/commit/ea6c628d6497a69b982fb6398318b3ac93c6ea6a))
* **VVirtualScroll:** dividers skewing virtual offsets estimation ([cb60a1f](https://github.com/vuetifyjs/vuetify/commit/cb60a1f6dcc4b77cc155bba1337619a0b3aaf78c))
* **VVirtualScroll:** scrollToIndex retries locking manual scroll ([f1cf0b0](https://github.com/vuetifyjs/vuetify/commit/f1cf0b025cd6ae38952e7d370c49ed0a09a5e197)), closes [#23133](https://github.com/vuetifyjs/vuetify/issues/23133)

#### v4.1.10 (2026-08-18)
### :wrench: Bug Fixes

* **VDataTable:** key cells to prevent slot reuse ([#23124](https://github.com/vuetifyjs/vuetify/issues/23124)) ([a9528b5](https://github.com/vuetifyjs/vuetify/commit/a9528b528d8d2ecfd75ad26249c0e1dc61c8cc08)), closes [#23123](https://github.com/vuetifyjs/vuetify/issues/23123)
* **VDatePicker:** restore the hover preview for range selection ([6c1dee2](https://github.com/vuetifyjs/vuetify/commit/6c1dee2fd45c07906ca9cddbe69553a75fa5e371))
* **VDialog:** avoid error when unmounted while closing ([#23054](https://github.com/vuetifyjs/vuetify/issues/23054)) ([8293f4c](https://github.com/vuetifyjs/vuetify/commit/8293f4c1abe8fa4b6fad60110fc34858a21b7547)), closes [#23053](https://github.com/vuetifyjs/vuetify/issues/23053)
* **VNumberInput:** snap to min/max when using buttons and value is out of range ([#23109](https://github.com/vuetifyjs/vuetify/issues/23109)) ([a35ab72](https://github.com/vuetifyjs/vuetify/commit/a35ab726b0524549edc3dd1f770e6d216134ff48)), closes [#23098](https://github.com/vuetifyjs/vuetify/issues/23098)
* **VOverlay:** reliably return focus to activator when eager ([c879795](https://github.com/vuetifyjs/vuetify/commit/c87979562564563d8c94e3bdf1fc0f2a2fa6ee12))
* **VProgressLinear:** restore `left`/`right` animation in split variant ([537a5f7](https://github.com/vuetifyjs/vuetify/commit/537a5f7b30a0b33e6fab550670737de70a794e8b))
* **VProgressLinear:** keep indeterminate bars visible in Firefox ([694fcdb](https://github.com/vuetify
… (truncated, see release page)

#### v4.1.9 (2026-08-13)
### :wrench: Bug Fixes

* **rounded:** restore classes for side/corner values containing 0 ([27962f3](https://github.com/vuetifyjs/vuetify/commit/27962f37f0fa6967f310ab494312e1425a0a9693)), closes [#23090](https://github.com/vuetifyjs/vuetify/issues/23090)
* **validation:** consistently validate cleared fields ([58b5537](https://github.com/vuetifyjs/vuetify/commit/58b553770656b5fffb7cd88dfe2718d2d3c919df)), closes [#23084](https://github.com/vuetifyjs/vuetify/issues/23084)
* **VDataTableVirtual:** height accounting when expanding multiple rows ([6f5f04b](https://github.com/vuetifyjs/vuetify/commit/6f5f04be0835aec39023360f61d884c619f8922f)), closes [#23014](https://github.com/vuetifyjs/vuetify/issues/23014)
* **VSelect:** focus correct item after opening with keyboard (Shadow DOM) ([#23102](https://github.com/vuetifyjs/vuetify/issues/23102)) ([8d15390](https://github.com/vuetifyjs/vuetify/commit/8d153908dffb7592eb389ddbfbab955a0ccc977f)), closes [#23101](https://github.com/vuetifyjs/vuetify/issues/23101)
* **VVirtualScroll:** ignore zero-height items when estimating spacer ([abe744e](https://github.com/vuetifyjs/vuetify/commit/abe744e1ad1171fe1777e0a84ef188050021fd63))

#### v4.1.8 (2026-08-07)
### :wrench: Bug Fixes

* accept Vue 3.6 prereleases in the vue peer range ([#23040](https://github.com/vuetifyjs/vuetify/issues/23040)) ([831fb2d](https://github.com/vuetifyjs/vuetify/commit/831fb2d7e06271d332d3f01d4df9937883906c00))
* **theme:** correct color-scheme for light theme ([#23071](https://github.com/vuetifyjs/vuetify/issues/23071)) ([9df2c71](https://github.com/vuetifyjs/vuetify/commit/9df2c71aea6f2281a0316e4493a59d385fbc89eb)), closes [#22119](https://github.com/vuetifyjs/vuetify/issues/22119)
* **VFileUpload:** avoid SSR hydration mismatch on empty file list ([4cd5288](https://github.com/vuetifyjs/vuetify/commit/4cd5288bbb55532ab049b0d0db2a3e06b8439506)), closes [#23086](https://github.com/vuetifyjs/vuetify/issues/23086)
* **VNumberInput:** strip grouping separator before parsing number ([94e94a9](https://github.com/vuetifyjs/vuetify/commit/94e94a92a3edf8afd8b9dcd7e56fcbd4961661fe)), closes [#23050](https://github.com/vuetifyjs/vuetify/issues/23050)
* **VOverlay:** resolve ownership from the activator instead of aria-owns ([a57ec6e](https://github.com/vuetifyjs/vuetify/commit/a57ec6e965cfea68aec7387a06d35e0c42e20c8a)), closes [#23056](https://github.com/vuetifyjs/vuetify/issues/23056)
* **VOverlay:** correct viewport size for "desktop view" on Android ([8849b6b](https://github.com/vuetifyjs/vuetify/commit/8849b6b15f098c5d607fe14577a12e79464eb9d2)), closes [#22124](https://github.com/vuetifyjs/vuetify/issues/22124)

#### v4.1.7 (2026-07-30)
### :wrench: Bug Fixes

* **elevation:** `hover-elevation` prop should not require `elevation` ([378f593](https://github.com/vuetifyjs/vuetify/commit/378f59353dd5ffa2bc3e9897b9e6e9d3e9a0ce9d))
* **VAutocomplete,VCombobox:** camelize item props for prepend icon and avatar ([8a20623](https://github.com/vuetifyjs/vuetify/commit/8a20623d354fb497bb5f7458d9e416031721a835)), closes [#20989](https://github.com/vuetifyjs/vuetify/issues/20989)
* **VProgressLinear,VIconBtn:** avoid Vite v8 dropping transition timing ([f23af8a](https://github.com/vuetifyjs/vuetify/commit/f23af8a11a74e1a7aadfd8bbcdc8ef674ad6314d)), closes [#23046](https://github.com/vuetifyjs/vuetify/issues/23046)
* **VStepperVerticalItem:** unnecessary error color to step content ([fce4eaa](https://github.com/vuetifyjs/vuetify/commit/fce4eaa07f40c1c4dab8338f4c946f10af35c639)), closes [#23032](https://github.com/vuetifyjs/vuetify/issues/23032)
* **VStepperWindow/VTouch:** guard against double teardown ([#23030](https://github.com/vuetifyjs/vuetify/issues/23030)) ([54a2b6a](https://github.com/vuetifyjs/vuetify/commit/54a2b6a7dcb84a9894368f2ebd8bf52c3108f266))
* **VTextField:** respect `hide-details="auto"` with counter ([#22620](https://github.com/vuetifyjs/vuetify/issues/22620)) ([a94efe4](https://github.com/vuetifyjs/vuetify/commit/a94efe4a53072865e89bc53196dc261ec50c6fe4)), closes [#19998](https://github.com/vuetifyjs/vuetify/issues/19998)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.4...v4.1.11

## 2026-09-05 18:29:13

- `vuetify` 4.1.11 → 4.1.4

### vuetify 4.1.11 → 4.1.4

No matching GitHub releases found for the span — diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.11...v4.1.4

## 2026-09-05 05:06:46

- `vuetify` 4.1.4 → 4.1.11

### vuetify 4.1.4 → 4.1.11

#### v4.1.11 (2026-08-19)
### :wrench: Bug Fixes

* **useLink:** prevent flash for every `to` component on page refresh ([#23131](https://github.com/vuetifyjs/vuetify/issues/23131)) ([7bce68d](https://github.com/vuetifyjs/vuetify/commit/7bce68d1b752717e5c9d2217931f45271a7eb8a7))
* **VRow:** restore `dense` to 8px gutter ([ea6c628](https://github.com/vuetifyjs/vuetify/commit/ea6c628d6497a69b982fb6398318b3ac93c6ea6a))
* **VVirtualScroll:** dividers skewing virtual offsets estimation ([cb60a1f](https://github.com/vuetifyjs/vuetify/commit/cb60a1f6dcc4b77cc155bba1337619a0b3aaf78c))
* **VVirtualScroll:** scrollToIndex retries locking manual scroll ([f1cf0b0](https://github.com/vuetifyjs/vuetify/commit/f1cf0b025cd6ae38952e7d370c49ed0a09a5e197)), closes [#23133](https://github.com/vuetifyjs/vuetify/issues/23133)

#### v4.1.10 (2026-08-18)
### :wrench: Bug Fixes

* **VDataTable:** key cells to prevent slot reuse ([#23124](https://github.com/vuetifyjs/vuetify/issues/23124)) ([a9528b5](https://github.com/vuetifyjs/vuetify/commit/a9528b528d8d2ecfd75ad26249c0e1dc61c8cc08)), closes [#23123](https://github.com/vuetifyjs/vuetify/issues/23123)
* **VDatePicker:** restore the hover preview for range selection ([6c1dee2](https://github.com/vuetifyjs/vuetify/commit/6c1dee2fd45c07906ca9cddbe69553a75fa5e371))
* **VDialog:** avoid error when unmounted while closing ([#23054](https://github.com/vuetifyjs/vuetify/issues/23054)) ([8293f4c](https://github.com/vuetifyjs/vuetify/commit/8293f4c1abe8fa4b6fad60110fc34858a21b7547)), closes [#23053](https://github.com/vuetifyjs/vuetify/issues/23053)
* **VNumberInput:** snap to min/max when using buttons and value is out of range ([#23109](https://github.com/vuetifyjs/vuetify/issues/23109)) ([a35ab72](https://github.com/vuetifyjs/vuetify/commit/a35ab726b0524549edc3dd1f770e6d216134ff48)), closes [#23098](https://github.com/vuetifyjs/vuetify/issues/23098)
* **VOverlay:** reliably return focus to activator when eager ([c879795](https://github.com/vuetifyjs/vuetify/commit/c87979562564563d8c94e3bdf1fc0f2a2fa6ee12))
* **VProgressLinear:** restore `left`/`right` animation in split variant ([537a5f7](https://github.com/vuetifyjs/vuetify/commit/537a5f7b30a0b33e6fab550670737de70a794e8b))
* **VProgressLinear:** keep indeterminate bars visible in Firefox ([694fcdb](https://github.com/vuetify
… (truncated, see release page)

#### v4.1.9 (2026-08-13)
### :wrench: Bug Fixes

* **rounded:** restore classes for side/corner values containing 0 ([27962f3](https://github.com/vuetifyjs/vuetify/commit/27962f37f0fa6967f310ab494312e1425a0a9693)), closes [#23090](https://github.com/vuetifyjs/vuetify/issues/23090)
* **validation:** consistently validate cleared fields ([58b5537](https://github.com/vuetifyjs/vuetify/commit/58b553770656b5fffb7cd88dfe2718d2d3c919df)), closes [#23084](https://github.com/vuetifyjs/vuetify/issues/23084)
* **VDataTableVirtual:** height accounting when expanding multiple rows ([6f5f04b](https://github.com/vuetifyjs/vuetify/commit/6f5f04be0835aec39023360f61d884c619f8922f)), closes [#23014](https://github.com/vuetifyjs/vuetify/issues/23014)
* **VSelect:** focus correct item after opening with keyboard (Shadow DOM) ([#23102](https://github.com/vuetifyjs/vuetify/issues/23102)) ([8d15390](https://github.com/vuetifyjs/vuetify/commit/8d153908dffb7592eb389ddbfbab955a0ccc977f)), closes [#23101](https://github.com/vuetifyjs/vuetify/issues/23101)
* **VVirtualScroll:** ignore zero-height items when estimating spacer ([abe744e](https://github.com/vuetifyjs/vuetify/commit/abe744e1ad1171fe1777e0a84ef188050021fd63))

#### v4.1.8 (2026-08-07)
### :wrench: Bug Fixes

* accept Vue 3.6 prereleases in the vue peer range ([#23040](https://github.com/vuetifyjs/vuetify/issues/23040)) ([831fb2d](https://github.com/vuetifyjs/vuetify/commit/831fb2d7e06271d332d3f01d4df9937883906c00))
* **theme:** correct color-scheme for light theme ([#23071](https://github.com/vuetifyjs/vuetify/issues/23071)) ([9df2c71](https://github.com/vuetifyjs/vuetify/commit/9df2c71aea6f2281a0316e4493a59d385fbc89eb)), closes [#22119](https://github.com/vuetifyjs/vuetify/issues/22119)
* **VFileUpload:** avoid SSR hydration mismatch on empty file list ([4cd5288](https://github.com/vuetifyjs/vuetify/commit/4cd5288bbb55532ab049b0d0db2a3e06b8439506)), closes [#23086](https://github.com/vuetifyjs/vuetify/issues/23086)
* **VNumberInput:** strip grouping separator before parsing number ([94e94a9](https://github.com/vuetifyjs/vuetify/commit/94e94a92a3edf8afd8b9dcd7e56fcbd4961661fe)), closes [#23050](https://github.com/vuetifyjs/vuetify/issues/23050)
* **VOverlay:** resolve ownership from the activator instead of aria-owns ([a57ec6e](https://github.com/vuetifyjs/vuetify/commit/a57ec6e965cfea68aec7387a06d35e0c42e20c8a)), closes [#23056](https://github.com/vuetifyjs/vuetify/issues/23056)
* **VOverlay:** correct viewport size for "desktop view" on Android ([8849b6b](https://github.com/vuetifyjs/vuetify/commit/8849b6b15f098c5d607fe14577a12e79464eb9d2)), closes [#22124](https://github.com/vuetifyjs/vuetify/issues/22124)

#### v4.1.7 (2026-07-30)
### :wrench: Bug Fixes

* **elevation:** `hover-elevation` prop should not require `elevation` ([378f593](https://github.com/vuetifyjs/vuetify/commit/378f59353dd5ffa2bc3e9897b9e6e9d3e9a0ce9d))
* **VAutocomplete,VCombobox:** camelize item props for prepend icon and avatar ([8a20623](https://github.com/vuetifyjs/vuetify/commit/8a20623d354fb497bb5f7458d9e416031721a835)), closes [#20989](https://github.com/vuetifyjs/vuetify/issues/20989)
* **VProgressLinear,VIconBtn:** avoid Vite v8 dropping transition timing ([f23af8a](https://github.com/vuetifyjs/vuetify/commit/f23af8a11a74e1a7aadfd8bbcdc8ef674ad6314d)), closes [#23046](https://github.com/vuetifyjs/vuetify/issues/23046)
* **VStepperVerticalItem:** unnecessary error color to step content ([fce4eaa](https://github.com/vuetifyjs/vuetify/commit/fce4eaa07f40c1c4dab8338f4c946f10af35c639)), closes [#23032](https://github.com/vuetifyjs/vuetify/issues/23032)
* **VStepperWindow/VTouch:** guard against double teardown ([#23030](https://github.com/vuetifyjs/vuetify/issues/23030)) ([54a2b6a](https://github.com/vuetifyjs/vuetify/commit/54a2b6a7dcb84a9894368f2ebd8bf52c3108f266))
* **VTextField:** respect `hide-details="auto"` with counter ([#22620](https://github.com/vuetifyjs/vuetify/issues/22620)) ([a94efe4](https://github.com/vuetifyjs/vuetify/commit/a94efe4a53072865e89bc53196dc261ec50c6fe4)), closes [#19998](https://github.com/vuetifyjs/vuetify/issues/19998)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.4...v4.1.11

## 2026-09-04 01:59:58

- `vuetify` 4.2.0 → 4.1.4

### vuetify 4.2.0 → 4.1.4

No matching GitHub releases found for the span — diff: https://github.com/vuetifyjs/vuetify/compare/v4.2.0...v4.1.4

## 2026-09-03 17:56:50

- `vuetify` 4.1.11 → 4.2.0

### vuetify 4.1.11 → 4.2.0

#### v4.2.0 (2026-09-02)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds are running low. The team needed to scale down and is barely able to compensate the contributors for their work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

<h1 id="release-introduction" class="text-h4">v4.2.0 (Crusader)</h1>

<h2 id="component-promotions">🏅 Features promotions</h2>

The following components have been promoted to the core framework from labs:

* [rules](https://vuetifyjs.com/en/features/rules/)

<h2 id="release-notes">💯 Release notes</h2>

### :rocket: Features

* **inputs:** add open-on-focus to inputs with VMenu ([#23126](https://github.com/vuetifyjs/vuetify/issues/23126)) ([44e789f](https://github.com/vuetifyjs/vuetify/commit/44e789f18899a4f906460a83bdc766d478d14209)), closes [#22934](https://github.com/vuetifyjs/vuetify/issues/22934)
* **rules:** promote from labs ([2871f71](https://github.com/vuetifyjs/vuetify/commit/2871f71d9089d86240959d5cf05a3bbe8e127b1c))
* **util:** consume @vuetify/v0 utilities in core ([#23039](https://github.com/vuetifyjs/vuetify/issues/23039)) ([94b72d5](https://github.com/vuetifyjs/vuetify/commit/94b72d5e5f
… (truncated, see release page)

#### v4.1.13 (2026-09-02)
### :wrench: Bug Fixes

* **VCalendar:** show border for outside days when calendar has events ([#22617](https://github.com/vuetifyjs/vuetify/issues/22617)) ([7f0ab91](https://github.com/vuetifyjs/vuetify/commit/7f0ab9156fd69893cbe4698576ec63c97e3534c8)), closes [#22516](https://github.com/vuetifyjs/vuetify/issues/22516)
* **VMenu:** focus selected item when opening with arrow keys ([d65e89e](https://github.com/vuetifyjs/vuetify/commit/d65e89e3131167a56874ac211df1a22f1ee3e1db)), closes [#23157](https://github.com/vuetifyjs/vuetify/issues/23157)

### :microscope: Code Refactoring

* **styles:** replace map-deep-get with builtin map.get ([dc2245e](https://github.com/vuetifyjs/vuetify/commit/dc2245e625f20cbc8c19e6b122b10325c4f8d6bb))

#### v4.2.0-beta.0 (2026-08-27)
### :rocket: Features

* **inputs:** add open-on-focus to inputs with VMenu ([#23126](https://github.com/vuetifyjs/vuetify/issues/23126)) ([44e789f](https://github.com/vuetifyjs/vuetify/commit/44e789f18899a4f906460a83bdc766d478d14209)), closes [#22934](https://github.com/vuetifyjs/vuetify/issues/22934)
* **rules:** promote from labs ([2871f71](https://github.com/vuetifyjs/vuetify/commit/2871f71d9089d86240959d5cf05a3bbe8e127b1c))
* **util:** consume @vuetify/v0 utilities in core ([#23039](https://github.com/vuetifyjs/vuetify/issues/23039)) ([94b72d5](https://github.com/vuetifyjs/vuetify/commit/94b72d5e5ffe644cfb41cc21b38811e353a72146))
* **VAutocomplete,VCombobox:** add `close-on-input-click` prop ([#23023](https://github.com/vuetifyjs/vuetify/issues/23023)) ([5dfeb32](https://github.com/vuetifyjs/vuetify/commit/5dfeb32d791371d138b89e07c627fc373d7704c8)), closes [#23021](https://github.com/vuetifyjs/vuetify/issues/23021)
* **VBtnGroup:** add `size` prop to align with standalone buttons ([9b46baa](https://github.com/vuetifyjs/vuetify/commit/9b46baabff7a82ee61cedbe1a311287ac220f90e)), closes [#16054](https://github.com/vuetifyjs/vuetify/issues/16054)
* **VCombobox:** add `trim-values` prop ([#22895](https://github.com/vuetifyjs/vuetify/issues/22895)) ([2614f43](https://github.com/vuetifyjs/vuetify/commit/2614f431e532c928129ee49055e0e2455358d037)), closes [#14874](https://github.com/vuetifyjs/vuetify/issues/14874)
* **VDateInput:** auto-fill separators while typing ([#230
… (truncated, see release page)

#### v4.1.12 (2026-08-26)
### :wrench: Bug Fixes

* **locale:** update translation keys for Arabic ([f61c453](https://github.com/vuetifyjs/vuetify/commit/f61c453c9d2e11ba46aae46eb64acbfa08b08f4b))
* **locale:** correct mistranslations and russianisms in uk.ts ([#23139](https://github.com/vuetifyjs/vuetify/issues/23139)) ([f40d0d6](https://github.com/vuetifyjs/vuetify/commit/f40d0d616aeab70f2b183554a3d244841b879371))
* **VOtpInput:** update translations for aria-label ([8912406](https://github.com/vuetifyjs/vuetify/commit/89124068a4ca75037a02151b0a80935d005bd55d))
* **VOverlay:** use the resolved position to align with new target ([63cccbb](https://github.com/vuetifyjs/vuetify/commit/63cccbb755b4e6c86d0cc4cf4d54616b4e98dc39)), closes [#23138](https://github.com/vuetifyjs/vuetify/issues/23138)
* **VProgressLinear:** apply round-bar with reverse and buffer ([55fed01](https://github.com/vuetifyjs/vuetify/commit/55fed01446366cc1631af929398dbc5ce7b950f4)), closes [#23143](https://github.com/vuetifyjs/vuetify/issues/23143)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.11...v4.2.0

## 2026-09-02 10:09:32

- `vuetify` 4.1.11 installed, 4.2.0 available on npm

### vuetify — 4.2.0 available (running 4.1.11)

#### v4.2.0 (2026-09-02)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds are running low. The team needed to scale down and is barely able to compensate the contributors for their work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

<h1 id="release-introduction" class="text-h4">v4.2.0 (Crusader)</h1>

<h2 id="component-promotions">🏅 Features promotions</h2>

The following components have been promoted to the core framework from labs:

* [rules](https://vuetifyjs.com/en/features/rules/)

<h2 id="release-notes">💯 Release notes</h2>

### :rocket: Features

* **inputs:** add open-on-focus to inputs with VMenu ([#23126](https://github.com/vuetifyjs/vuetify/issues/23126)) ([44e789f](https://github.com/vuetifyjs/vuetify/commit/44e789f18899a4f906460a83bdc766d478d14209)), closes [#22934](https://github.com/vuetifyjs/vuetify/issues/22934)
* **rules:** promote from labs ([2871f71](https://github.com/vuetifyjs/vuetify/commit/2871f71d9089d86240959d5cf05a3bbe8e127b1c))
* **util:** consume @vuetify/v0 utilities in core ([#23039](https://github.com/vuetifyjs/vuetify/issues/23039)) ([94b72d5](https://github.com/vuetifyjs/vuetify/commit/94b72d5e5f
… (truncated, see release page)

#### v4.1.13 (2026-09-02)
### :wrench: Bug Fixes

* **VCalendar:** show border for outside days when calendar has events ([#22617](https://github.com/vuetifyjs/vuetify/issues/22617)) ([7f0ab91](https://github.com/vuetifyjs/vuetify/commit/7f0ab9156fd69893cbe4698576ec63c97e3534c8)), closes [#22516](https://github.com/vuetifyjs/vuetify/issues/22516)
* **VMenu:** focus selected item when opening with arrow keys ([d65e89e](https://github.com/vuetifyjs/vuetify/commit/d65e89e3131167a56874ac211df1a22f1ee3e1db)), closes [#23157](https://github.com/vuetifyjs/vuetify/issues/23157)

### :microscope: Code Refactoring

* **styles:** replace map-deep-get with builtin map.get ([dc2245e](https://github.com/vuetifyjs/vuetify/commit/dc2245e625f20cbc8c19e6b122b10325c4f8d6bb))

#### v4.2.0-beta.0 (2026-08-27)
### :rocket: Features

* **inputs:** add open-on-focus to inputs with VMenu ([#23126](https://github.com/vuetifyjs/vuetify/issues/23126)) ([44e789f](https://github.com/vuetifyjs/vuetify/commit/44e789f18899a4f906460a83bdc766d478d14209)), closes [#22934](https://github.com/vuetifyjs/vuetify/issues/22934)
* **rules:** promote from labs ([2871f71](https://github.com/vuetifyjs/vuetify/commit/2871f71d9089d86240959d5cf05a3bbe8e127b1c))
* **util:** consume @vuetify/v0 utilities in core ([#23039](https://github.com/vuetifyjs/vuetify/issues/23039)) ([94b72d5](https://github.com/vuetifyjs/vuetify/commit/94b72d5e5ffe644cfb41cc21b38811e353a72146))
* **VAutocomplete,VCombobox:** add `close-on-input-click` prop ([#23023](https://github.com/vuetifyjs/vuetify/issues/23023)) ([5dfeb32](https://github.com/vuetifyjs/vuetify/commit/5dfeb32d791371d138b89e07c627fc373d7704c8)), closes [#23021](https://github.com/vuetifyjs/vuetify/issues/23021)
* **VBtnGroup:** add `size` prop to align with standalone buttons ([9b46baa](https://github.com/vuetifyjs/vuetify/commit/9b46baabff7a82ee61cedbe1a311287ac220f90e)), closes [#16054](https://github.com/vuetifyjs/vuetify/issues/16054)
* **VCombobox:** add `trim-values` prop ([#22895](https://github.com/vuetifyjs/vuetify/issues/22895)) ([2614f43](https://github.com/vuetifyjs/vuetify/commit/2614f431e532c928129ee49055e0e2455358d037)), closes [#14874](https://github.com/vuetifyjs/vuetify/issues/14874)
* **VDateInput:** auto-fill separators while typing ([#230
… (truncated, see release page)

#### v4.1.12 (2026-08-26)
### :wrench: Bug Fixes

* **locale:** update translation keys for Arabic ([f61c453](https://github.com/vuetifyjs/vuetify/commit/f61c453c9d2e11ba46aae46eb64acbfa08b08f4b))
* **locale:** correct mistranslations and russianisms in uk.ts ([#23139](https://github.com/vuetifyjs/vuetify/issues/23139)) ([f40d0d6](https://github.com/vuetifyjs/vuetify/commit/f40d0d616aeab70f2b183554a3d244841b879371))
* **VOtpInput:** update translations for aria-label ([8912406](https://github.com/vuetifyjs/vuetify/commit/89124068a4ca75037a02151b0a80935d005bd55d))
* **VOverlay:** use the resolved position to align with new target ([63cccbb](https://github.com/vuetifyjs/vuetify/commit/63cccbb755b4e6c86d0cc4cf4d54616b4e98dc39)), closes [#23138](https://github.com/vuetifyjs/vuetify/issues/23138)
* **VProgressLinear:** apply round-bar with reverse and buffer ([55fed01](https://github.com/vuetifyjs/vuetify/commit/55fed01446366cc1631af929398dbc5ce7b950f4)), closes [#23143](https://github.com/vuetifyjs/vuetify/issues/23143)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.11...v4.2.0

## 2026-08-29 15:46:54

- `vuetify` 4.1.11 installed, 4.1.12 available on npm

### vuetify — 4.1.12 available (running 4.1.11)

#### v4.1.12 (2026-08-26)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds are running low. The team needed to scale down and is barely able to compensate the contributors for their work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **locale:** update translation keys for Arabic ([f61c453](https://github.com/vuetifyjs/vuetify/commit/f61c453c9d2e11ba46aae46eb64acbfa08b08f4b))
* **locale:** correct mistranslations and russianisms in uk.ts ([#23139](https://github.com/vuetifyjs/vuetify/issues/23139)) ([f40d0d6](https://github.com/vuetifyjs/vuetify/commit/f40d0d616aeab70f2b183554a3d244841b879371))
* **VOtpInput:** update translations for aria-label ([8912406](https://github.com/vuetifyjs/vuetify/commit/89124068a4ca75037a02151b0a80935d005bd55d))
* **VOverlay:** use the resolved position to align with new target ([63cccbb](https://github.com/vuetifyjs/vuetify/commit/63cccbb755b4e6c86d0cc4cf4d54616b4e98dc39)), closes [#23138](https://github.com/vuetifyjs/vuetify/issues/23138)
* **VProgressLinear:** apply round-bar with reverse and buffer ([55fed01](https://github.com/vuetifyjs/vuetify/commit/55fed01446366cc1631af929398db
… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.11...v4.1.12

## 2026-08-22 22:56:48

- `vuetify` 4.1.7 → 4.1.11

### vuetify 4.1.7 → 4.1.11

#### v4.1.11 (2026-08-19)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds are running low. The team needed to scale down and is barely able to compensate the contributors for their work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **useLink:** prevent flash for every `to` component on page refresh ([#23131](https://github.com/vuetifyjs/vuetify/issues/23131)) ([7bce68d](https://github.com/vuetifyjs/vuetify/commit/7bce68d1b752717e5c9d2217931f45271a7eb8a7))
* **VRow:** restore `dense` to 8px gutter ([ea6c628](https://github.com/vuetifyjs/vuetify/commit/ea6c628d6497a69b982fb6398318b3ac93c6ea6a))
* **VVirtualScroll:** dividers skewing virtual offsets estimation ([cb60a1f](https://github.com/vuetifyjs/vuetify/commit/cb60a1f6dcc4b77cc155bba1337619a0b3aaf78c))
* **VVirtualScroll:** scrollToIndex retries locking manual scroll ([f1cf0b0](https://github.com/vuetifyjs/vuetify/commit/f1cf0b025cd6ae38952e7d370c49ed0a09a5e197)), closes [#23133](https://github.com/vuetifyjs/vuetify/issues/23133)

#### v4.1.10 (2026-08-18)
### :wrench: Bug Fixes

* **VDataTable:** key cells to prevent slot reuse ([#23124](https://github.com/vuetifyjs/vuetify/issues/23124)) ([a9528b5](https://github.com/vuetifyjs/vuetify/commit/a9528b528d8d2ecfd75ad26249c0e1dc61c8cc08)), closes [#23123](https://github.com/vuetifyjs/vuetify/issues/23123)
* **VDatePicker:** restore the hover preview for range selection ([6c1dee2](https://github.com/vuetifyjs/vuetify/commit/6c1dee2fd45c07906ca9cddbe69553a75fa5e371))
* **VDialog:** avoid error when unmounted while closing ([#23054](https://github.com/vuetifyjs/vuetify/issues/23054)) ([8293f4c](https://github.com/vuetifyjs/vuetify/commit/8293f4c1abe8fa4b6fad60110fc34858a21b7547)), closes [#23053](https://github.com/vuetifyjs/vuetify/issues/23053)
* **VNumberInput:** snap to min/max when using buttons and value is out of range ([#23109](https://github.com/vuetifyjs/vuetify/issues/23109)) ([a35ab72](https://github.com/vuetifyjs/vuetify/commit/a35ab726b0524549edc3dd1f770e6d216134ff48)), closes [#23098](https://github.com/vuetifyjs/vuetify/issues/23098)
* **VOverlay:** reliably return focus to activator when eager ([c879795](https://github.com/vuetifyjs/vuetify/commit/c87979562564563d8c94e3bdf1fc0f2a2fa6ee12))
* **VProgressLinear:** restore `left`/`right` animation in split variant ([537a5f7](https://github.com/vuetifyjs/vuetify/commit/537a5f7b30a0b33e6fab550670737de70a794e8b))
* **VProgressLinear:** keep indeterminate bars visible in Firefox ([694fcdb](https://github.com/vuetify
… (truncated, see release page)

#### v4.1.9 (2026-08-13)
### :wrench: Bug Fixes

* **rounded:** restore classes for side/corner values containing 0 ([27962f3](https://github.com/vuetifyjs/vuetify/commit/27962f37f0fa6967f310ab494312e1425a0a9693)), closes [#23090](https://github.com/vuetifyjs/vuetify/issues/23090)
* **validation:** consistently validate cleared fields ([58b5537](https://github.com/vuetifyjs/vuetify/commit/58b553770656b5fffb7cd88dfe2718d2d3c919df)), closes [#23084](https://github.com/vuetifyjs/vuetify/issues/23084)
* **VDataTableVirtual:** height accounting when expanding multiple rows ([6f5f04b](https://github.com/vuetifyjs/vuetify/commit/6f5f04be0835aec39023360f61d884c619f8922f)), closes [#23014](https://github.com/vuetifyjs/vuetify/issues/23014)
* **VSelect:** focus correct item after opening with keyboard (Shadow DOM) ([#23102](https://github.com/vuetifyjs/vuetify/issues/23102)) ([8d15390](https://github.com/vuetifyjs/vuetify/commit/8d153908dffb7592eb389ddbfbab955a0ccc977f)), closes [#23101](https://github.com/vuetifyjs/vuetify/issues/23101)
* **VVirtualScroll:** ignore zero-height items when estimating spacer ([abe744e](https://github.com/vuetifyjs/vuetify/commit/abe744e1ad1171fe1777e0a84ef188050021fd63))

#### v4.1.8 (2026-08-07)
### :wrench: Bug Fixes

* accept Vue 3.6 prereleases in the vue peer range ([#23040](https://github.com/vuetifyjs/vuetify/issues/23040)) ([831fb2d](https://github.com/vuetifyjs/vuetify/commit/831fb2d7e06271d332d3f01d4df9937883906c00))
* **theme:** correct color-scheme for light theme ([#23071](https://github.com/vuetifyjs/vuetify/issues/23071)) ([9df2c71](https://github.com/vuetifyjs/vuetify/commit/9df2c71aea6f2281a0316e4493a59d385fbc89eb)), closes [#22119](https://github.com/vuetifyjs/vuetify/issues/22119)
* **VFileUpload:** avoid SSR hydration mismatch on empty file list ([4cd5288](https://github.com/vuetifyjs/vuetify/commit/4cd5288bbb55532ab049b0d0db2a3e06b8439506)), closes [#23086](https://github.com/vuetifyjs/vuetify/issues/23086)
* **VNumberInput:** strip grouping separator before parsing number ([94e94a9](https://github.com/vuetifyjs/vuetify/commit/94e94a92a3edf8afd8b9dcd7e56fcbd4961661fe)), closes [#23050](https://github.com/vuetifyjs/vuetify/issues/23050)
* **VOverlay:** resolve ownership from the activator instead of aria-owns ([a57ec6e](https://github.com/vuetifyjs/vuetify/commit/a57ec6e965cfea68aec7387a06d35e0c42e20c8a)), closes [#23056](https://github.com/vuetifyjs/vuetify/issues/23056)
* **VOverlay:** correct viewport size for "desktop view" on Android ([8849b6b](https://github.com/vuetifyjs/vuetify/commit/8849b6b15f098c5d607fe14577a12e79464eb9d2)), closes [#22124](https://github.com/vuetifyjs/vuetify/issues/22124)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.7...v4.1.11

## 2026-08-22 14:25:21

- `vuetify` 4.1.4 → 4.1.7

### vuetify 4.1.4 → 4.1.7

#### v4.1.7 (2026-07-30)
### :wrench: Bug Fixes

* **elevation:** `hover-elevation` prop should not require `elevation` ([378f593](https://github.com/vuetifyjs/vuetify/commit/378f59353dd5ffa2bc3e9897b9e6e9d3e9a0ce9d))
* **VAutocomplete,VCombobox:** camelize item props for prepend icon and avatar ([8a20623](https://github.com/vuetifyjs/vuetify/commit/8a20623d354fb497bb5f7458d9e416031721a835)), closes [#20989](https://github.com/vuetifyjs/vuetify/issues/20989)
* **VProgressLinear,VIconBtn:** avoid Vite v8 dropping transition timing ([f23af8a](https://github.com/vuetifyjs/vuetify/commit/f23af8a11a74e1a7aadfd8bbcdc8ef674ad6314d)), closes [#23046](https://github.com/vuetifyjs/vuetify/issues/23046)
* **VStepperVerticalItem:** unnecessary error color to step content ([fce4eaa](https://github.com/vuetifyjs/vuetify/commit/fce4eaa07f40c1c4dab8338f4c946f10af35c639)), closes [#23032](https://github.com/vuetifyjs/vuetify/issues/23032)
* **VStepperWindow/VTouch:** guard against double teardown ([#23030](https://github.com/vuetifyjs/vuetify/issues/23030)) ([54a2b6a](https://github.com/vuetifyjs/vuetify/commit/54a2b6a7dcb84a9894368f2ebd8bf52c3108f266))
* **VTextField:** respect `hide-details="auto"` with counter ([#22620](https://github.com/vuetifyjs/vuetify/issues/22620)) ([a94efe4](https://github.com/vuetifyjs/vuetify/commit/a94efe4a53072865e89bc53196dc261ec50c6fe4)), closes [#19998](https://github.com/vuetifyjs/vuetify/issues/19998)

#### v4.1.6 (2026-07-23)
### :wrench: Bug Fixes

* **defaults:** keep nested root defaults through teleport reset ([#23015](https://github.com/vuetifyjs/vuetify/issues/23015)) ([3ad37e6](https://github.com/vuetifyjs/vuetify/commit/3ad37e60da0e36dc75fe011b4f7e9272c4261b4d)), closes [#23009](https://github.com/vuetifyjs/vuetify/issues/23009) [#22506](https://github.com/vuetifyjs/vuetify/issues/22506) [#21814](https://github.com/vuetifyjs/vuetify/issues/21814)
* **VDataTableVirtual:** avoid scroll glitches with expanded rows ([#23014](https://github.com/vuetifyjs/vuetify/issues/23014)) ([bb6d1ef](https://github.com/vuetifyjs/vuetify/commit/bb6d1ef08dc9f4da3715553acce1942c725b765b)), closes [#20457](https://github.com/vuetifyjs/vuetify/issues/20457)
* **VDialog:** defer auto-focus until the inner field is focusable ([8908e7e](https://github.com/vuetifyjs/vuetify/commit/8908e7e7c264a8695579b92b8b92b434eb50af4d)), closes [#18456](https://github.com/vuetifyjs/vuetify/issues/18456)
* **VDialog/VField/etc.:** correct focus resolution in Shadow DOM ([#23027](https://github.com/vuetifyjs/vuetify/issues/23027)) ([27504ff](https://github.com/vuetifyjs/vuetify/commit/27504ff280d293ed122f3e72f4c7a9503be62bc0))
* **VImg:** handle image ref deferred by Nuxt page transition ([0f72baf](https://github.com/vuetifyjs/vuetify/commit/0f72bafd9a12c751b22938c0225d8fb7f1c45868)), closes [#23011](https://github.com/vuetifyjs/vuetify/issues/23011)
* **VList:** resolve keyboard navigation inside an open Shadow DOM ([#23024
… (truncated, see release page)

#### v4.1.5 (2026-07-13)
### :wrench: Bug Fixes

* **types:** preserve RouteLocationRaw in emitted declarations ([d4d7b4b](https://github.com/vuetifyjs/vuetify/commit/d4d7b4be423a174030a4b1331429775ff80439ff)), closes [#22615](https://github.com/vuetifyjs/vuetify/issues/22615)
* **VCalendar:** prevent next day hours when customizing intervals ([4e36892](https://github.com/vuetifyjs/vuetify/commit/4e3689204599ca3446086868db12b67c25eff65e))
* **VCalendar:** add missing interval props ([#23000](https://github.com/vuetifyjs/vuetify/issues/23000)) ([d1f6f96](https://github.com/vuetifyjs/vuetify/commit/d1f6f9646e6eff1c8b93e5def1f12c43e3279abe)), closes [#22718](https://github.com/vuetifyjs/vuetify/issues/22718)
* **VDataTable:** hide empty header cell in mobile view ([a759055](https://github.com/vuetifyjs/vuetify/commit/a7590552c48dd2c355e9ed9d8b7f915f99820320))
* **VOverlay:** skip click-outside DOM scan for inactive overlays ([74e297f](https://github.com/vuetifyjs/vuetify/commit/74e297f55c11892bcb29596b7d1ee20b2e634f8b)), closes [#22995](https://github.com/vuetifyjs/vuetify/issues/22995)
* **VSwitch:** resolve inset thumb scale ratios in Sass ([86fcfaa](https://github.com/vuetifyjs/vuetify/commit/86fcfaad3e8b7b41407ab4170cdece33283b1c80)), closes [#23004](https://github.com/vuetifyjs/vuetify/issues/23004)
* **VTreeview:** search should match reactive nodes when using return-object ([#22640](https://github.com/vuetifyjs/vuetify/issues/22640)) ([1e92d74](https://github.com/vuetifyjs/vuetify/commit/
… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.4...v4.1.7

## 2026-08-22 02:52:42

- `vuetify` 4.1.7 → 4.1.4

### vuetify 4.1.7 → 4.1.4

No matching GitHub releases found for the span — diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.7...v4.1.4

## 2026-08-20 04:14:29

- `vuetify` 4.1.7 installed, 4.1.11 available on npm

### vuetify — 4.1.11 available (running 4.1.7)

#### v4.1.11 (2026-08-19)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds are running low. The team needed to scale down and is barely able to compensate the contributors for their work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **useLink:** prevent flash for every `to` component on page refresh ([#23131](https://github.com/vuetifyjs/vuetify/issues/23131)) ([7bce68d](https://github.com/vuetifyjs/vuetify/commit/7bce68d1b752717e5c9d2217931f45271a7eb8a7))
* **VRow:** restore `dense` to 8px gutter ([ea6c628](https://github.com/vuetifyjs/vuetify/commit/ea6c628d6497a69b982fb6398318b3ac93c6ea6a))
* **VVirtualScroll:** dividers skewing virtual offsets estimation ([cb60a1f](https://github.com/vuetifyjs/vuetify/commit/cb60a1f6dcc4b77cc155bba1337619a0b3aaf78c))
* **VVirtualScroll:** scrollToIndex retries locking manual scroll ([f1cf0b0](https://github.com/vuetifyjs/vuetify/commit/f1cf0b025cd6ae38952e7d370c49ed0a09a5e197)), closes [#23133](https://github.com/vuetifyjs/vuetify/issues/23133)

#### v4.1.10 (2026-08-18)
### :wrench: Bug Fixes

* **VDataTable:** key cells to prevent slot reuse ([#23124](https://github.com/vuetifyjs/vuetify/issues/23124)) ([a9528b5](https://github.com/vuetifyjs/vuetify/commit/a9528b528d8d2ecfd75ad26249c0e1dc61c8cc08)), closes [#23123](https://github.com/vuetifyjs/vuetify/issues/23123)
* **VDatePicker:** restore the hover preview for range selection ([6c1dee2](https://github.com/vuetifyjs/vuetify/commit/6c1dee2fd45c07906ca9cddbe69553a75fa5e371))
* **VDialog:** avoid error when unmounted while closing ([#23054](https://github.com/vuetifyjs/vuetify/issues/23054)) ([8293f4c](https://github.com/vuetifyjs/vuetify/commit/8293f4c1abe8fa4b6fad60110fc34858a21b7547)), closes [#23053](https://github.com/vuetifyjs/vuetify/issues/23053)
* **VNumberInput:** snap to min/max when using buttons and value is out of range ([#23109](https://github.com/vuetifyjs/vuetify/issues/23109)) ([a35ab72](https://github.com/vuetifyjs/vuetify/commit/a35ab726b0524549edc3dd1f770e6d216134ff48)), closes [#23098](https://github.com/vuetifyjs/vuetify/issues/23098)
* **VOverlay:** reliably return focus to activator when eager ([c879795](https://github.com/vuetifyjs/vuetify/commit/c87979562564563d8c94e3bdf1fc0f2a2fa6ee12))
* **VProgressLinear:** restore `left`/`right` animation in split variant ([537a5f7](https://github.com/vuetifyjs/vuetify/commit/537a5f7b30a0b33e6fab550670737de70a794e8b))
* **VProgressLinear:** keep indeterminate bars visible in Firefox ([694fcdb](https://github.com/vuetify
… (truncated, see release page)

#### v4.1.9 (2026-08-13)
### :wrench: Bug Fixes

* **rounded:** restore classes for side/corner values containing 0 ([27962f3](https://github.com/vuetifyjs/vuetify/commit/27962f37f0fa6967f310ab494312e1425a0a9693)), closes [#23090](https://github.com/vuetifyjs/vuetify/issues/23090)
* **validation:** consistently validate cleared fields ([58b5537](https://github.com/vuetifyjs/vuetify/commit/58b553770656b5fffb7cd88dfe2718d2d3c919df)), closes [#23084](https://github.com/vuetifyjs/vuetify/issues/23084)
* **VDataTableVirtual:** height accounting when expanding multiple rows ([6f5f04b](https://github.com/vuetifyjs/vuetify/commit/6f5f04be0835aec39023360f61d884c619f8922f)), closes [#23014](https://github.com/vuetifyjs/vuetify/issues/23014)
* **VSelect:** focus correct item after opening with keyboard (Shadow DOM) ([#23102](https://github.com/vuetifyjs/vuetify/issues/23102)) ([8d15390](https://github.com/vuetifyjs/vuetify/commit/8d153908dffb7592eb389ddbfbab955a0ccc977f)), closes [#23101](https://github.com/vuetifyjs/vuetify/issues/23101)
* **VVirtualScroll:** ignore zero-height items when estimating spacer ([abe744e](https://github.com/vuetifyjs/vuetify/commit/abe744e1ad1171fe1777e0a84ef188050021fd63))

#### v4.1.8 (2026-08-07)
### :wrench: Bug Fixes

* accept Vue 3.6 prereleases in the vue peer range ([#23040](https://github.com/vuetifyjs/vuetify/issues/23040)) ([831fb2d](https://github.com/vuetifyjs/vuetify/commit/831fb2d7e06271d332d3f01d4df9937883906c00))
* **theme:** correct color-scheme for light theme ([#23071](https://github.com/vuetifyjs/vuetify/issues/23071)) ([9df2c71](https://github.com/vuetifyjs/vuetify/commit/9df2c71aea6f2281a0316e4493a59d385fbc89eb)), closes [#22119](https://github.com/vuetifyjs/vuetify/issues/22119)
* **VFileUpload:** avoid SSR hydration mismatch on empty file list ([4cd5288](https://github.com/vuetifyjs/vuetify/commit/4cd5288bbb55532ab049b0d0db2a3e06b8439506)), closes [#23086](https://github.com/vuetifyjs/vuetify/issues/23086)
* **VNumberInput:** strip grouping separator before parsing number ([94e94a9](https://github.com/vuetifyjs/vuetify/commit/94e94a92a3edf8afd8b9dcd7e56fcbd4961661fe)), closes [#23050](https://github.com/vuetifyjs/vuetify/issues/23050)
* **VOverlay:** resolve ownership from the activator instead of aria-owns ([a57ec6e](https://github.com/vuetifyjs/vuetify/commit/a57ec6e965cfea68aec7387a06d35e0c42e20c8a)), closes [#23056](https://github.com/vuetifyjs/vuetify/issues/23056)
* **VOverlay:** correct viewport size for "desktop view" on Android ([8849b6b](https://github.com/vuetifyjs/vuetify/commit/8849b6b15f098c5d607fe14577a12e79464eb9d2)), closes [#22124](https://github.com/vuetifyjs/vuetify/issues/22124)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.7...v4.1.11

## 2026-08-19 00:15:11

- `vuetify` 4.1.7 installed, 4.1.10 available on npm

### vuetify — 4.1.10 available (running 4.1.7)

#### v4.1.10 (2026-08-18)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **VDataTable:** key cells to prevent slot reuse ([#23124](https://github.com/vuetifyjs/vuetify/issues/23124)) ([a9528b5](https://github.com/vuetifyjs/vuetify/commit/a9528b528d8d2ecfd75ad26249c0e1dc61c8cc08)), closes [#23123](https://github.com/vuetifyjs/vuetify/issues/23123)
* **VDatePicker:** restore the hover preview for range selection ([6c1dee2](https://github.com/vuetifyjs/vuetify/commit/6c1dee2fd45c07906ca9cddbe69553a75fa5e371))
* **VDialog:** avoid error when unmounted while closing ([#23054](https://github.com/vuetifyjs/vuetify/issues/23054)) ([8293f4c](https://github.com/vuetifyjs/vuetify/commi
… (truncated, see release page)

#### v4.1.9 (2026-08-13)
### :wrench: Bug Fixes

* **rounded:** restore classes for side/corner values containing 0 ([27962f3](https://github.com/vuetifyjs/vuetify/commit/27962f37f0fa6967f310ab494312e1425a0a9693)), closes [#23090](https://github.com/vuetifyjs/vuetify/issues/23090)
* **validation:** consistently validate cleared fields ([58b5537](https://github.com/vuetifyjs/vuetify/commit/58b553770656b5fffb7cd88dfe2718d2d3c919df)), closes [#23084](https://github.com/vuetifyjs/vuetify/issues/23084)
* **VDataTableVirtual:** height accounting when expanding multiple rows ([6f5f04b](https://github.com/vuetifyjs/vuetify/commit/6f5f04be0835aec39023360f61d884c619f8922f)), closes [#23014](https://github.com/vuetifyjs/vuetify/issues/23014)
* **VSelect:** focus correct item after opening with keyboard (Shadow DOM) ([#23102](https://github.com/vuetifyjs/vuetify/issues/23102)) ([8d15390](https://github.com/vuetifyjs/vuetify/commit/8d153908dffb7592eb389ddbfbab955a0ccc977f)), closes [#23101](https://github.com/vuetifyjs/vuetify/issues/23101)
* **VVirtualScroll:** ignore zero-height items when estimating spacer ([abe744e](https://github.com/vuetifyjs/vuetify/commit/abe744e1ad1171fe1777e0a84ef188050021fd63))

#### v4.1.8 (2026-08-07)
### :wrench: Bug Fixes

* accept Vue 3.6 prereleases in the vue peer range ([#23040](https://github.com/vuetifyjs/vuetify/issues/23040)) ([831fb2d](https://github.com/vuetifyjs/vuetify/commit/831fb2d7e06271d332d3f01d4df9937883906c00))
* **theme:** correct color-scheme for light theme ([#23071](https://github.com/vuetifyjs/vuetify/issues/23071)) ([9df2c71](https://github.com/vuetifyjs/vuetify/commit/9df2c71aea6f2281a0316e4493a59d385fbc89eb)), closes [#22119](https://github.com/vuetifyjs/vuetify/issues/22119)
* **VFileUpload:** avoid SSR hydration mismatch on empty file list ([4cd5288](https://github.com/vuetifyjs/vuetify/commit/4cd5288bbb55532ab049b0d0db2a3e06b8439506)), closes [#23086](https://github.com/vuetifyjs/vuetify/issues/23086)
* **VNumberInput:** strip grouping separator before parsing number ([94e94a9](https://github.com/vuetifyjs/vuetify/commit/94e94a92a3edf8afd8b9dcd7e56fcbd4961661fe)), closes [#23050](https://github.com/vuetifyjs/vuetify/issues/23050)
* **VOverlay:** resolve ownership from the activator instead of aria-owns ([a57ec6e](https://github.com/vuetifyjs/vuetify/commit/a57ec6e965cfea68aec7387a06d35e0c42e20c8a)), closes [#23056](https://github.com/vuetifyjs/vuetify/issues/23056)
* **VOverlay:** correct viewport size for "desktop view" on Android ([8849b6b](https://github.com/vuetifyjs/vuetify/commit/8849b6b15f098c5d607fe14577a12e79464eb9d2)), closes [#22124](https://github.com/vuetifyjs/vuetify/issues/22124)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.7...v4.1.10

## 2026-08-13 16:30:30

- `vuetify` 4.1.7 installed, 4.1.9 available on npm

### vuetify — 4.1.9 available (running 4.1.7)

#### v4.1.9 (2026-08-13)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **rounded:** restore classes for side/corner values containing 0 ([27962f3](https://github.com/vuetifyjs/vuetify/commit/27962f37f0fa6967f310ab494312e1425a0a9693)), closes [#23090](https://github.com/vuetifyjs/vuetify/issues/23090)
* **validation:** consistently validate cleared fields ([58b5537](https://github.com/vuetifyjs/vuetify/commit/58b553770656b5fffb7cd88dfe2718d2d3c919df)), closes [#23084](https://github.com/vuetifyjs/vuetify/issues/23084)
* **VDataTableVirtual:** height accounting when expanding multiple rows ([6f5f04b](https://github.com/vuetifyjs/vuetify/commit/6f5f04be0835aec39023360f61d884c
… (truncated, see release page)

#### v4.1.8 (2026-08-07)
### :wrench: Bug Fixes

* accept Vue 3.6 prereleases in the vue peer range ([#23040](https://github.com/vuetifyjs/vuetify/issues/23040)) ([831fb2d](https://github.com/vuetifyjs/vuetify/commit/831fb2d7e06271d332d3f01d4df9937883906c00))
* **theme:** correct color-scheme for light theme ([#23071](https://github.com/vuetifyjs/vuetify/issues/23071)) ([9df2c71](https://github.com/vuetifyjs/vuetify/commit/9df2c71aea6f2281a0316e4493a59d385fbc89eb)), closes [#22119](https://github.com/vuetifyjs/vuetify/issues/22119)
* **VFileUpload:** avoid SSR hydration mismatch on empty file list ([4cd5288](https://github.com/vuetifyjs/vuetify/commit/4cd5288bbb55532ab049b0d0db2a3e06b8439506)), closes [#23086](https://github.com/vuetifyjs/vuetify/issues/23086)
* **VNumberInput:** strip grouping separator before parsing number ([94e94a9](https://github.com/vuetifyjs/vuetify/commit/94e94a92a3edf8afd8b9dcd7e56fcbd4961661fe)), closes [#23050](https://github.com/vuetifyjs/vuetify/issues/23050)
* **VOverlay:** resolve ownership from the activator instead of aria-owns ([a57ec6e](https://github.com/vuetifyjs/vuetify/commit/a57ec6e965cfea68aec7387a06d35e0c42e20c8a)), closes [#23056](https://github.com/vuetifyjs/vuetify/issues/23056)
* **VOverlay:** correct viewport size for "desktop view" on Android ([8849b6b](https://github.com/vuetifyjs/vuetify/commit/8849b6b15f098c5d607fe14577a12e79464eb9d2)), closes [#22124](https://github.com/vuetifyjs/vuetify/issues/22124)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.7...v4.1.9

## 2026-08-07 17:02:38

- `vuetify` 4.1.7 installed, 4.1.8 available on npm

### vuetify — 4.1.8 available (running 4.1.7)

#### v4.1.8 (2026-08-07)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* accept Vue 3.6 prereleases in the vue peer range ([#23040](https://github.com/vuetifyjs/vuetify/issues/23040)) ([831fb2d](https://github.com/vuetifyjs/vuetify/commit/831fb2d7e06271d332d3f01d4df9937883906c00))
* **theme:** correct color-scheme for light theme ([#23071](https://github.com/vuetifyjs/vuetify/issues/23071)) ([9df2c71](https://github.com/vuetifyjs/vuetify/commit/9df2c71aea6f2281a0316e4493a59d385fbc89eb)), closes [#22119](https://github.com/vuetifyjs/vuetify/issues/22119)
* **VFileUpload:** avoid SSR hydration mismatch on empty file list ([4cd5288](https://github.com/vuetifyjs/vuetify/commit/4
… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.7...v4.1.8

## 2026-08-02 05:08:37

- `vuetify` 4.1.5 → 4.1.7

### vuetify 4.1.5 → 4.1.7

#### v4.1.7 (2026-07-30)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **elevation:** `hover-elevation` prop should not require `elevation` ([378f593](https://github.com/vuetifyjs/vuetify/commit/378f59353dd5ffa2bc3e9897b9e6e9d3e9a0ce9d))
* **VAutocomplete,VCombobox:** camelize item props for prepend icon and avatar ([8a20623](https://github.com/vuetifyjs/vuetify/commit/8a20623d354fb497bb5f7458d9e416031721a835)), closes [#20989](https://github.com/vuetifyjs/vuetify/issues/20989)
* **VProgressLinear,VIconBtn:** avoid Vite v8 dropping transition timing ([f23af8a](https://github.com/vuetifyjs/vuetify/commit/f23af8a11a74e1a7aadfd8bbcdc8ef674ad6314d)), closes [#23046](https://gi
… (truncated, see release page)

#### v4.1.6 (2026-07-23)
### :wrench: Bug Fixes

* **defaults:** keep nested root defaults through teleport reset ([#23015](https://github.com/vuetifyjs/vuetify/issues/23015)) ([3ad37e6](https://github.com/vuetifyjs/vuetify/commit/3ad37e60da0e36dc75fe011b4f7e9272c4261b4d)), closes [#23009](https://github.com/vuetifyjs/vuetify/issues/23009) [#22506](https://github.com/vuetifyjs/vuetify/issues/22506) [#21814](https://github.com/vuetifyjs/vuetify/issues/21814)
* **VDataTableVirtual:** avoid scroll glitches with expanded rows ([#23014](https://github.com/vuetifyjs/vuetify/issues/23014)) ([bb6d1ef](https://github.com/vuetifyjs/vuetify/commit/bb6d1ef08dc9f4da3715553acce1942c725b765b)), closes [#20457](https://github.com/vuetifyjs/vuetify/issues/20457)
* **VDialog:** defer auto-focus until the inner field is focusable ([8908e7e](https://github.com/vuetifyjs/vuetify/commit/8908e7e7c264a8695579b92b8b92b434eb50af4d)), closes [#18456](https://github.com/vuetifyjs/vuetify/issues/18456)
* **VDialog/VField/etc.:** correct focus resolution in Shadow DOM ([#23027](https://github.com/vuetifyjs/vuetify/issues/23027)) ([27504ff](https://github.com/vuetifyjs/vuetify/commit/27504ff280d293ed122f3e72f4c7a9503be62bc0))
* **VImg:** handle image ref deferred by Nuxt page transition ([0f72baf](https://github.com/vuetifyjs/vuetify/commit/0f72bafd9a12c751b22938c0225d8fb7f1c45868)), closes [#23011](https://github.com/vuetifyjs/vuetify/issues/23011)
* **VList:** resolve keyboard navigation inside an open Shadow DOM ([#23024
… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.5...v4.1.7

## 2026-08-02 04:24:52

- `vuetify` 4.1.7 → 4.1.5

### vuetify 4.1.7 → 4.1.5

No matching GitHub releases found for the span — diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.7...v4.1.5

## 2026-08-02 03:48:47

- `vuetify` 4.1.5 → 4.1.7

### vuetify 4.1.5 → 4.1.7

#### v4.1.7 (2026-07-30)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **elevation:** `hover-elevation` prop should not require `elevation` ([378f593](https://github.com/vuetifyjs/vuetify/commit/378f59353dd5ffa2bc3e9897b9e6e9d3e9a0ce9d))
* **VAutocomplete,VCombobox:** camelize item props for prepend icon and avatar ([8a20623](https://github.com/vuetifyjs/vuetify/commit/8a20623d354fb497bb5f7458d9e416031721a835)), closes [#20989](https://github.com/vuetifyjs/vuetify/issues/20989)
* **VProgressLinear,VIconBtn:** avoid Vite v8 dropping transition timing ([f23af8a](https://github.com/vuetifyjs/vuetify/commit/f23af8a11a74e1a7aadfd8bbcdc8ef674ad6314d)), closes [#23046](https://gi
… (truncated, see release page)

#### v4.1.6 (2026-07-23)
### :wrench: Bug Fixes

* **defaults:** keep nested root defaults through teleport reset ([#23015](https://github.com/vuetifyjs/vuetify/issues/23015)) ([3ad37e6](https://github.com/vuetifyjs/vuetify/commit/3ad37e60da0e36dc75fe011b4f7e9272c4261b4d)), closes [#23009](https://github.com/vuetifyjs/vuetify/issues/23009) [#22506](https://github.com/vuetifyjs/vuetify/issues/22506) [#21814](https://github.com/vuetifyjs/vuetify/issues/21814)
* **VDataTableVirtual:** avoid scroll glitches with expanded rows ([#23014](https://github.com/vuetifyjs/vuetify/issues/23014)) ([bb6d1ef](https://github.com/vuetifyjs/vuetify/commit/bb6d1ef08dc9f4da3715553acce1942c725b765b)), closes [#20457](https://github.com/vuetifyjs/vuetify/issues/20457)
* **VDialog:** defer auto-focus until the inner field is focusable ([8908e7e](https://github.com/vuetifyjs/vuetify/commit/8908e7e7c264a8695579b92b8b92b434eb50af4d)), closes [#18456](https://github.com/vuetifyjs/vuetify/issues/18456)
* **VDialog/VField/etc.:** correct focus resolution in Shadow DOM ([#23027](https://github.com/vuetifyjs/vuetify/issues/23027)) ([27504ff](https://github.com/vuetifyjs/vuetify/commit/27504ff280d293ed122f3e72f4c7a9503be62bc0))
* **VImg:** handle image ref deferred by Nuxt page transition ([0f72baf](https://github.com/vuetifyjs/vuetify/commit/0f72bafd9a12c751b22938c0225d8fb7f1c45868)), closes [#23011](https://github.com/vuetifyjs/vuetify/issues/23011)
* **VList:** resolve keyboard navigation inside an open Shadow DOM ([#23024
… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.5...v4.1.7

## 2026-07-31 07:47:25

- `vuetify` 4.1.4 → 4.1.5

### vuetify 4.1.4 → 4.1.5

#### v4.1.5 (2026-07-13)
### :wrench: Bug Fixes

* **types:** preserve RouteLocationRaw in emitted declarations ([d4d7b4b](https://github.com/vuetifyjs/vuetify/commit/d4d7b4be423a174030a4b1331429775ff80439ff)), closes [#22615](https://github.com/vuetifyjs/vuetify/issues/22615)
* **VCalendar:** prevent next day hours when customizing intervals ([4e36892](https://github.com/vuetifyjs/vuetify/commit/4e3689204599ca3446086868db12b67c25eff65e))
* **VCalendar:** add missing interval props ([#23000](https://github.com/vuetifyjs/vuetify/issues/23000)) ([d1f6f96](https://github.com/vuetifyjs/vuetify/commit/d1f6f9646e6eff1c8b93e5def1f12c43e3279abe)), closes [#22718](https://github.com/vuetifyjs/vuetify/issues/22718)
* **VDataTable:** hide empty header cell in mobile view ([a759055](https://github.com/vuetifyjs/vuetify/commit/a7590552c48dd2c355e9ed9d8b7f915f99820320))
* **VOverlay:** skip click-outside DOM scan for inactive overlays ([74e297f](https://github.com/vuetifyjs/vuetify/commit/74e297f55c11892bcb29596b7d1ee20b2e634f8b)), closes [#22995](https://github.com/vuetifyjs/vuetify/issues/22995)
* **VSwitch:** resolve inset thumb scale ratios in Sass ([86fcfaa](https://github.com/vuetifyjs/vuetify/commit/86fcfaad3e8b7b41407ab4170cdece33283b1c80)), closes [#23004](https://github.com/vuetifyjs/vuetify/issues/23004)
* **VTreeview:** search should match reactive nodes when using return-object ([#22640](https://github.com/vuetifyjs/vuetify/issues/22640)) ([1e92d74](https://github.com/vuetifyjs/vuetify/commit/
… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.4...v4.1.5

## 2026-07-31 06:06:47

- `vuetify` 4.1.5 → 4.1.4

### vuetify 4.1.5 → 4.1.4

No matching GitHub releases found for the span — diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.5...v4.1.4

## 2026-07-31 02:05:07

- `vuetify` 4.1.5 installed, 4.1.7 available on npm

### vuetify — 4.1.7 available (running 4.1.5)

#### v4.1.7 (2026-07-30)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **elevation:** `hover-elevation` prop should not require `elevation` ([378f593](https://github.com/vuetifyjs/vuetify/commit/378f59353dd5ffa2bc3e9897b9e6e9d3e9a0ce9d))
* **VAutocomplete,VCombobox:** camelize item props for prepend icon and avatar ([8a20623](https://github.com/vuetifyjs/vuetify/commit/8a20623d354fb497bb5f7458d9e416031721a835)), closes [#20989](https://github.com/vuetifyjs/vuetify/issues/20989)
* **VProgressLinear,VIconBtn:** avoid Vite v8 dropping transition timing ([f23af8a](https://github.com/vuetifyjs/vuetify/commit/f23af8a11a74e1a7aadfd8bbcdc8ef674ad6314d)), closes [#23046](https://gi
… (truncated, see release page)

#### v4.1.6 (2026-07-23)
### :wrench: Bug Fixes

* **defaults:** keep nested root defaults through teleport reset ([#23015](https://github.com/vuetifyjs/vuetify/issues/23015)) ([3ad37e6](https://github.com/vuetifyjs/vuetify/commit/3ad37e60da0e36dc75fe011b4f7e9272c4261b4d)), closes [#23009](https://github.com/vuetifyjs/vuetify/issues/23009) [#22506](https://github.com/vuetifyjs/vuetify/issues/22506) [#21814](https://github.com/vuetifyjs/vuetify/issues/21814)
* **VDataTableVirtual:** avoid scroll glitches with expanded rows ([#23014](https://github.com/vuetifyjs/vuetify/issues/23014)) ([bb6d1ef](https://github.com/vuetifyjs/vuetify/commit/bb6d1ef08dc9f4da3715553acce1942c725b765b)), closes [#20457](https://github.com/vuetifyjs/vuetify/issues/20457)
* **VDialog:** defer auto-focus until the inner field is focusable ([8908e7e](https://github.com/vuetifyjs/vuetify/commit/8908e7e7c264a8695579b92b8b92b434eb50af4d)), closes [#18456](https://github.com/vuetifyjs/vuetify/issues/18456)
* **VDialog/VField/etc.:** correct focus resolution in Shadow DOM ([#23027](https://github.com/vuetifyjs/vuetify/issues/23027)) ([27504ff](https://github.com/vuetifyjs/vuetify/commit/27504ff280d293ed122f3e72f4c7a9503be62bc0))
* **VImg:** handle image ref deferred by Nuxt page transition ([0f72baf](https://github.com/vuetifyjs/vuetify/commit/0f72bafd9a12c751b22938c0225d8fb7f1c45868)), closes [#23011](https://github.com/vuetifyjs/vuetify/issues/23011)
* **VList:** resolve keyboard navigation inside an open Shadow DOM ([#23024
… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.5...v4.1.7

## 2026-07-25 02:06:14

- `vuetify` 4.1.4 → 4.1.5

### vuetify 4.1.4 → 4.1.5

#### v4.1.5 (2026-07-13)
### :wrench: Bug Fixes

* **types:** preserve RouteLocationRaw in emitted declarations ([d4d7b4b](https://github.com/vuetifyjs/vuetify/commit/d4d7b4be423a174030a4b1331429775ff80439ff)), closes [#22615](https://github.com/vuetifyjs/vuetify/issues/22615)
* **VCalendar:** prevent next day hours when customizing intervals ([4e36892](https://github.com/vuetifyjs/vuetify/commit/4e3689204599ca3446086868db12b67c25eff65e))
* **VCalendar:** add missing interval props ([#23000](https://github.com/vuetifyjs/vuetify/issues/23000)) ([d1f6f96](https://github.com/vuetifyjs/vuetify/commit/d1f6f9646e6eff1c8b93e5def1f12c43e3279abe)), closes [#22718](https://github.com/vuetifyjs/vuetify/issues/22718)
* **VDataTable:** hide empty header cell in mobile view ([a759055](https://github.com/vuetifyjs/vuetify/commit/a7590552c48dd2c355e9ed9d8b7f915f99820320))
* **VOverlay:** skip click-outside DOM scan for inactive overlays ([74e297f](https://github.com/vuetifyjs/vuetify/commit/74e297f55c11892bcb29596b7d1ee20b2e634f8b)), closes [#22995](https://github.com/vuetifyjs/vuetify/issues/22995)
* **VSwitch:** resolve inset thumb scale ratios in Sass ([86fcfaa](https://github.com/vuetifyjs/vuetify/commit/86fcfaad3e8b7b41407ab4170cdece33283b1c80)), closes [#23004](https://github.com/vuetifyjs/vuetify/issues/23004)
* **VTreeview:** search should match reactive nodes when using return-object ([#22640](https://github.com/vuetifyjs/vuetify/issues/22640)) ([1e92d74](https://github.com/vuetifyjs/vuetify/commit/
… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.4...v4.1.5

## 2026-07-25 01:18:16

- `vuetify` 4.1.5 → 4.1.4

### vuetify 4.1.5 → 4.1.4

No matching GitHub releases found for the span — diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.5...v4.1.4

## 2026-07-24 00:56:13

- `vuetify` 4.1.5 installed, 4.1.6 available on npm

### vuetify — 4.1.6 available (running 4.1.5)

#### v4.1.6 (2026-07-23)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **defaults:** keep nested root defaults through teleport reset ([#23015](https://github.com/vuetifyjs/vuetify/issues/23015)) ([3ad37e6](https://github.com/vuetifyjs/vuetify/commit/3ad37e60da0e36dc75fe011b4f7e9272c4261b4d)), closes [#23009](https://github.com/vuetifyjs/vuetify/issues/23009) [#22506](https://github.com/vuetifyjs/vuetify/issues/22506) [#21814](https://github.com/vuetifyjs/vuetify/issues/21814)
* **VDataTableVirtual:** avoid scroll glitches with expanded rows ([#23014](https://github.com/vuetifyjs/vuetify/issues/23014)) ([bb6d1ef](https://github.com/vuetifyjs/vuetify/commit/bb6d1ef08dc9f4da3
… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.5...v4.1.6

## 2026-07-21 01:03:14

- `vuetify` 4.1.1 → 4.1.5

### vuetify 4.1.1 → 4.1.5

#### v4.1.5 (2026-07-13)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **types:** preserve RouteLocationRaw in emitted declarations ([d4d7b4b](https://github.com/vuetifyjs/vuetify/commit/d4d7b4be423a174030a4b1331429775ff80439ff)), closes [#22615](https://github.com/vuetifyjs/vuetify/issues/22615)
* **VCalendar:** prevent next day hours when customizing intervals ([4e36892](https://github.com/vuetifyjs/vuetify/commit/4e3689204599ca3446086868db12b67c25eff65e))
* **VCalendar:** add missing interval props ([#23000](https://github.com/vuetifyjs/vuetify/issues/23000)) ([d1f6f96](https://github.com/vuetifyjs/vuetify/commit/d1f6f9646e6eff1c8b93e5def1f12c43e3279abe)), closes [#2271
… (truncated, see release page)

#### v4.1.4 (2026-07-07)
### :wrench: Bug Fixes

* **date:** correct locale on StringDateAdapter ([83ed8d4](https://github.com/vuetifyjs/vuetify/commit/83ed8d49b53c0f924f7047bd7c31b6523b5a2fe2))
* **theme:** provideTheme current should use computedThemes ([#22987](https://github.com/vuetifyjs/vuetify/issues/22987)) ([998fe6a](https://github.com/vuetifyjs/vuetify/commit/998fe6a8815d65982f45b5139d8a3fef6ab55b6e)), closes [#22986](https://github.com/vuetifyjs/vuetify/issues/22986)
* **VDateInput:** do not fill range on blur ([b7569fe](https://github.com/vuetifyjs/vuetify/commit/b7569fe4845502c0c0d485382773f6ea9ee7085b)), closes [#22984](https://github.com/vuetifyjs/vuetify/issues/22984)
* **VMenu:** correct close cascade for nested menus ([5902e09](https://github.com/vuetifyjs/vuetify/commit/5902e09bfca1c060567b68d32bde4daddf9882a6)), closes [#20003](https://github.com/vuetifyjs/vuetify/issues/20003) [#21606](https://github.com/vuetifyjs/vuetify/issues/21606) [#22227](https://github.com/vuetifyjs/vuetify/issues/22227)
* **VMenu:** correct click-outside detection when content resizes ([007f546](https://github.com/vuetifyjs/vuetify/commit/007f5462e3381418d8a5b62068a73c2c90dd6e1b)), closes [#22488](https://github.com/vuetifyjs/vuetify/issues/22488)
* **VNumberInput:** accept non-ASCII minus sign ([6063d7a](https://github.com/vuetifyjs/vuetify/commit/6063d7abd3f6e6ac48919c6aa2d19aa08a42fe8a)), closes [#22988](https://github.com/vuetifyjs/vuetify/issues/22988)
* **VNumberInput:** keep all decimals wh
… (truncated, see release page)

#### v4.1.3 (2026-07-02)
### :wrench: Bug Fixes

* **rounded:** translate `2xl`, `3xl`, etc. to classes ([0ea03f4](https://github.com/vuetifyjs/vuetify/commit/0ea03f4c2297081fbb558822b6716f0e63442a1f)), closes [#22978](https://github.com/vuetifyjs/vuetify/issues/22978)
* **VAutocomplete:** don't trigger keydown listener during IME composition ([#22974](https://github.com/vuetifyjs/vuetify/issues/22974)) ([c1ef7fa](https://github.com/vuetifyjs/vuetify/commit/c1ef7fa05836b6f8afc4227306b6cb5468ab3fd9))
* **VDataTable:** keep rows visible after hiding a column with a custom filter ([#22971](https://github.com/vuetifyjs/vuetify/issues/22971)) ([aea8e77](https://github.com/vuetifyjs/vuetify/commit/aea8e77e6c5482d3ece15200916f0be06aa77261)), closes [#22863](https://github.com/vuetifyjs/vuetify/issues/22863)
* **VDataTable:** apply text-align to columns with align 'start' ([02f5f81](https://github.com/vuetifyjs/vuetify/commit/02f5f810ea470af0d579311462280dd91b4957b4)), closes [#22979](https://github.com/vuetifyjs/vuetify/issues/22979)
* **VDateInput:** derive display format from date adapter locale ([#22976](https://github.com/vuetifyjs/vuetify/issues/22976)) ([962cda0](https://github.com/vuetifyjs/vuetify/commit/962cda09e4ef91cdfbc57476a5b5ac7f4076b436))
* **VDateInput:** do not ignore the first click when actions are visible ([7fb5ef8](https://github.com/vuetifyjs/vuetify/commit/7fb5ef8357576de3aea0127e95ffa7b3bd8115e0))
* **VOtpInput:** move focus correctly in RTL mode ([f0145aa](https://github.co
… (truncated, see release page)

#### v4.1.2 (2026-06-16)
### :wrench: Bug Fixes

* **theme:** async transition should return a Promise ([904f949](https://github.com/vuetifyjs/vuetify/commit/904f94956d671b2cbd8ce3f975aee2b63538771a)), closes [#22900](https://github.com/vuetifyjs/vuetify/issues/22900)
* **utilites:** merge height values into single group ([ff6e4e4](https://github.com/vuetifyjs/vuetify/commit/ff6e4e4169e0ad1435aef67da5f91cc4d33d4b44)), closes [#22916](https://github.com/vuetifyjs/vuetify/issues/22916)
* **VDialog:** clear inline styles when enabling fullscreen mode ([ea29378](https://github.com/vuetifyjs/vuetify/commit/ea293786199d5ce5711bf98354cd473eedaa64f9)), closes [#22926](https://github.com/vuetifyjs/vuetify/issues/22926)
* **VOverlay:** static location should snap to edges using CSS ([#22921](https://github.com/vuetifyjs/vuetify/issues/22921)) ([4fc3c8e](https://github.com/vuetifyjs/vuetify/commit/4fc3c8ebce1b3ffe01c6f28477d20ddb4ace0394)), closes [#22911](https://github.com/vuetifyjs/vuetify/issues/22911)
* **VOverlay:** do not clear position when closing ([923b3b6](https://github.com/vuetifyjs/vuetify/commit/923b3b6d3639e237fdbf6af3e96e0e73e0344377)), closes [#22930](https://github.com/vuetifyjs/vuetify/issues/22930)
* **VOverlay:** keep overlay attached with iOS keyboard open ([#22923](https://github.com/vuetifyjs/vuetify/issues/22923)) ([2e51298](https://github.com/vuetifyjs/vuetify/commit/2e51298132359f772fe50a42fecf851c27e5bfac)), closes [#22376](https://github.com/vuetifyjs/vuetify/issues/22376)

… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.1...v4.1.5

## 2026-07-15 00:56:50

- `vuetify` 4.1.1 installed, 4.1.5 available on npm

### vuetify — 4.1.5 available (running 4.1.1)

#### v4.1.5 (2026-07-13)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **types:** preserve RouteLocationRaw in emitted declarations ([d4d7b4b](https://github.com/vuetifyjs/vuetify/commit/d4d7b4be423a174030a4b1331429775ff80439ff)), closes [#22615](https://github.com/vuetifyjs/vuetify/issues/22615)
* **VCalendar:** prevent next day hours when customizing intervals ([4e36892](https://github.com/vuetifyjs/vuetify/commit/4e3689204599ca3446086868db12b67c25eff65e))
* **VCalendar:** add missing interval props ([#23000](https://github.com/vuetifyjs/vuetify/issues/23000)) ([d1f6f96](https://github.com/vuetifyjs/vuetify/commit/d1f6f9646e6eff1c8b93e5def1f12c43e3279abe)), closes [#2271
… (truncated, see release page)

#### v4.1.4 (2026-07-07)
### :wrench: Bug Fixes

* **date:** correct locale on StringDateAdapter ([83ed8d4](https://github.com/vuetifyjs/vuetify/commit/83ed8d49b53c0f924f7047bd7c31b6523b5a2fe2))
* **theme:** provideTheme current should use computedThemes ([#22987](https://github.com/vuetifyjs/vuetify/issues/22987)) ([998fe6a](https://github.com/vuetifyjs/vuetify/commit/998fe6a8815d65982f45b5139d8a3fef6ab55b6e)), closes [#22986](https://github.com/vuetifyjs/vuetify/issues/22986)
* **VDateInput:** do not fill range on blur ([b7569fe](https://github.com/vuetifyjs/vuetify/commit/b7569fe4845502c0c0d485382773f6ea9ee7085b)), closes [#22984](https://github.com/vuetifyjs/vuetify/issues/22984)
* **VMenu:** correct close cascade for nested menus ([5902e09](https://github.com/vuetifyjs/vuetify/commit/5902e09bfca1c060567b68d32bde4daddf9882a6)), closes [#20003](https://github.com/vuetifyjs/vuetify/issues/20003) [#21606](https://github.com/vuetifyjs/vuetify/issues/21606) [#22227](https://github.com/vuetifyjs/vuetify/issues/22227)
* **VMenu:** correct click-outside detection when content resizes ([007f546](https://github.com/vuetifyjs/vuetify/commit/007f5462e3381418d8a5b62068a73c2c90dd6e1b)), closes [#22488](https://github.com/vuetifyjs/vuetify/issues/22488)
* **VNumberInput:** accept non-ASCII minus sign ([6063d7a](https://github.com/vuetifyjs/vuetify/commit/6063d7abd3f6e6ac48919c6aa2d19aa08a42fe8a)), closes [#22988](https://github.com/vuetifyjs/vuetify/issues/22988)
* **VNumberInput:** keep all decimals wh
… (truncated, see release page)

#### v4.1.3 (2026-07-02)
### :wrench: Bug Fixes

* **rounded:** translate `2xl`, `3xl`, etc. to classes ([0ea03f4](https://github.com/vuetifyjs/vuetify/commit/0ea03f4c2297081fbb558822b6716f0e63442a1f)), closes [#22978](https://github.com/vuetifyjs/vuetify/issues/22978)
* **VAutocomplete:** don't trigger keydown listener during IME composition ([#22974](https://github.com/vuetifyjs/vuetify/issues/22974)) ([c1ef7fa](https://github.com/vuetifyjs/vuetify/commit/c1ef7fa05836b6f8afc4227306b6cb5468ab3fd9))
* **VDataTable:** keep rows visible after hiding a column with a custom filter ([#22971](https://github.com/vuetifyjs/vuetify/issues/22971)) ([aea8e77](https://github.com/vuetifyjs/vuetify/commit/aea8e77e6c5482d3ece15200916f0be06aa77261)), closes [#22863](https://github.com/vuetifyjs/vuetify/issues/22863)
* **VDataTable:** apply text-align to columns with align 'start' ([02f5f81](https://github.com/vuetifyjs/vuetify/commit/02f5f810ea470af0d579311462280dd91b4957b4)), closes [#22979](https://github.com/vuetifyjs/vuetify/issues/22979)
* **VDateInput:** derive display format from date adapter locale ([#22976](https://github.com/vuetifyjs/vuetify/issues/22976)) ([962cda0](https://github.com/vuetifyjs/vuetify/commit/962cda09e4ef91cdfbc57476a5b5ac7f4076b436))
* **VDateInput:** do not ignore the first click when actions are visible ([7fb5ef8](https://github.com/vuetifyjs/vuetify/commit/7fb5ef8357576de3aea0127e95ffa7b3bd8115e0))
* **VOtpInput:** move focus correctly in RTL mode ([f0145aa](https://github.co
… (truncated, see release page)

#### v4.1.2 (2026-06-16)
### :wrench: Bug Fixes

* **theme:** async transition should return a Promise ([904f949](https://github.com/vuetifyjs/vuetify/commit/904f94956d671b2cbd8ce3f975aee2b63538771a)), closes [#22900](https://github.com/vuetifyjs/vuetify/issues/22900)
* **utilites:** merge height values into single group ([ff6e4e4](https://github.com/vuetifyjs/vuetify/commit/ff6e4e4169e0ad1435aef67da5f91cc4d33d4b44)), closes [#22916](https://github.com/vuetifyjs/vuetify/issues/22916)
* **VDialog:** clear inline styles when enabling fullscreen mode ([ea29378](https://github.com/vuetifyjs/vuetify/commit/ea293786199d5ce5711bf98354cd473eedaa64f9)), closes [#22926](https://github.com/vuetifyjs/vuetify/issues/22926)
* **VOverlay:** static location should snap to edges using CSS ([#22921](https://github.com/vuetifyjs/vuetify/issues/22921)) ([4fc3c8e](https://github.com/vuetifyjs/vuetify/commit/4fc3c8ebce1b3ffe01c6f28477d20ddb4ace0394)), closes [#22911](https://github.com/vuetifyjs/vuetify/issues/22911)
* **VOverlay:** do not clear position when closing ([923b3b6](https://github.com/vuetifyjs/vuetify/commit/923b3b6d3639e237fdbf6af3e96e0e73e0344377)), closes [#22930](https://github.com/vuetifyjs/vuetify/issues/22930)
* **VOverlay:** keep overlay attached with iOS keyboard open ([#22923](https://github.com/vuetifyjs/vuetify/issues/22923)) ([2e51298](https://github.com/vuetifyjs/vuetify/commit/2e51298132359f772fe50a42fecf851c27e5bfac)), closes [#22376](https://github.com/vuetifyjs/vuetify/issues/22376)

… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.1...v4.1.5

## 2026-07-08 04:06:41

- `vuetify` 4.1.4 → 4.1.1

### vuetify 4.1.4 → 4.1.1

No matching GitHub releases found for the span — diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.4...v4.1.1

## 2026-07-08 03:34:16

- `vuetify` 4.1.1 → 4.1.4

### vuetify 4.1.1 → 4.1.4

#### v4.1.4 (2026-07-07)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **date:** correct locale on StringDateAdapter ([83ed8d4](https://github.com/vuetifyjs/vuetify/commit/83ed8d49b53c0f924f7047bd7c31b6523b5a2fe2))
* **theme:** provideTheme current should use computedThemes ([#22987](https://github.com/vuetifyjs/vuetify/issues/22987)) ([998fe6a](https://github.com/vuetifyjs/vuetify/commit/998fe6a8815d65982f45b5139d8a3fef6ab55b6e)), closes [#22986](https://github.com/vuetifyjs/vuetify/issues/22986)
* **VDateInput:** do not fill range on blur ([b7569fe](https://github.com/vuetifyjs/vuetify/commit/b7569fe4845502c0c0d485382773f6ea9ee7085b)), closes [#22984](https://github.com/
… (truncated, see release page)

#### v4.1.3 (2026-07-02)
### :wrench: Bug Fixes

* **rounded:** translate `2xl`, `3xl`, etc. to classes ([0ea03f4](https://github.com/vuetifyjs/vuetify/commit/0ea03f4c2297081fbb558822b6716f0e63442a1f)), closes [#22978](https://github.com/vuetifyjs/vuetify/issues/22978)
* **VAutocomplete:** don't trigger keydown listener during IME composition ([#22974](https://github.com/vuetifyjs/vuetify/issues/22974)) ([c1ef7fa](https://github.com/vuetifyjs/vuetify/commit/c1ef7fa05836b6f8afc4227306b6cb5468ab3fd9))
* **VDataTable:** keep rows visible after hiding a column with a custom filter ([#22971](https://github.com/vuetifyjs/vuetify/issues/22971)) ([aea8e77](https://github.com/vuetifyjs/vuetify/commit/aea8e77e6c5482d3ece15200916f0be06aa77261)), closes [#22863](https://github.com/vuetifyjs/vuetify/issues/22863)
* **VDataTable:** apply text-align to columns with align 'start' ([02f5f81](https://github.com/vuetifyjs/vuetify/commit/02f5f810ea470af0d579311462280dd91b4957b4)), closes [#22979](https://github.com/vuetifyjs/vuetify/issues/22979)
* **VDateInput:** derive display format from date adapter locale ([#22976](https://github.com/vuetifyjs/vuetify/issues/22976)) ([962cda0](https://github.com/vuetifyjs/vuetify/commit/962cda09e4ef91cdfbc57476a5b5ac7f4076b436))
* **VDateInput:** do not ignore the first click when actions are visible ([7fb5ef8](https://github.com/vuetifyjs/vuetify/commit/7fb5ef8357576de3aea0127e95ffa7b3bd8115e0))
* **VOtpInput:** move focus correctly in RTL mode ([f0145aa](https://github.co
… (truncated, see release page)

#### v4.1.2 (2026-06-16)
### :wrench: Bug Fixes

* **theme:** async transition should return a Promise ([904f949](https://github.com/vuetifyjs/vuetify/commit/904f94956d671b2cbd8ce3f975aee2b63538771a)), closes [#22900](https://github.com/vuetifyjs/vuetify/issues/22900)
* **utilites:** merge height values into single group ([ff6e4e4](https://github.com/vuetifyjs/vuetify/commit/ff6e4e4169e0ad1435aef67da5f91cc4d33d4b44)), closes [#22916](https://github.com/vuetifyjs/vuetify/issues/22916)
* **VDialog:** clear inline styles when enabling fullscreen mode ([ea29378](https://github.com/vuetifyjs/vuetify/commit/ea293786199d5ce5711bf98354cd473eedaa64f9)), closes [#22926](https://github.com/vuetifyjs/vuetify/issues/22926)
* **VOverlay:** static location should snap to edges using CSS ([#22921](https://github.com/vuetifyjs/vuetify/issues/22921)) ([4fc3c8e](https://github.com/vuetifyjs/vuetify/commit/4fc3c8ebce1b3ffe01c6f28477d20ddb4ace0394)), closes [#22911](https://github.com/vuetifyjs/vuetify/issues/22911)
* **VOverlay:** do not clear position when closing ([923b3b6](https://github.com/vuetifyjs/vuetify/commit/923b3b6d3639e237fdbf6af3e96e0e73e0344377)), closes [#22930](https://github.com/vuetifyjs/vuetify/issues/22930)
* **VOverlay:** keep overlay attached with iOS keyboard open ([#22923](https://github.com/vuetifyjs/vuetify/issues/22923)) ([2e51298](https://github.com/vuetifyjs/vuetify/commit/2e51298132359f772fe50a42fecf851c27e5bfac)), closes [#22376](https://github.com/vuetifyjs/vuetify/issues/22376)

… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.1...v4.1.4

## 2026-07-08 03:12:51

- `vuetify` 4.1.4 → 4.1.1

### vuetify 4.1.4 → 4.1.1

No matching GitHub releases found for the span — diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.4...v4.1.1

## 2026-07-08 03:08:02

- `vuetify` 4.1.1 → 4.1.4

### vuetify 4.1.1 → 4.1.4

#### v4.1.4 (2026-07-07)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **date:** correct locale on StringDateAdapter ([83ed8d4](https://github.com/vuetifyjs/vuetify/commit/83ed8d49b53c0f924f7047bd7c31b6523b5a2fe2))
* **theme:** provideTheme current should use computedThemes ([#22987](https://github.com/vuetifyjs/vuetify/issues/22987)) ([998fe6a](https://github.com/vuetifyjs/vuetify/commit/998fe6a8815d65982f45b5139d8a3fef6ab55b6e)), closes [#22986](https://github.com/vuetifyjs/vuetify/issues/22986)
* **VDateInput:** do not fill range on blur ([b7569fe](https://github.com/vuetifyjs/vuetify/commit/b7569fe4845502c0c0d485382773f6ea9ee7085b)), closes [#22984](https://github.com/
… (truncated, see release page)

#### v4.1.3 (2026-07-02)
### :wrench: Bug Fixes

* **rounded:** translate `2xl`, `3xl`, etc. to classes ([0ea03f4](https://github.com/vuetifyjs/vuetify/commit/0ea03f4c2297081fbb558822b6716f0e63442a1f)), closes [#22978](https://github.com/vuetifyjs/vuetify/issues/22978)
* **VAutocomplete:** don't trigger keydown listener during IME composition ([#22974](https://github.com/vuetifyjs/vuetify/issues/22974)) ([c1ef7fa](https://github.com/vuetifyjs/vuetify/commit/c1ef7fa05836b6f8afc4227306b6cb5468ab3fd9))
* **VDataTable:** keep rows visible after hiding a column with a custom filter ([#22971](https://github.com/vuetifyjs/vuetify/issues/22971)) ([aea8e77](https://github.com/vuetifyjs/vuetify/commit/aea8e77e6c5482d3ece15200916f0be06aa77261)), closes [#22863](https://github.com/vuetifyjs/vuetify/issues/22863)
* **VDataTable:** apply text-align to columns with align 'start' ([02f5f81](https://github.com/vuetifyjs/vuetify/commit/02f5f810ea470af0d579311462280dd91b4957b4)), closes [#22979](https://github.com/vuetifyjs/vuetify/issues/22979)
* **VDateInput:** derive display format from date adapter locale ([#22976](https://github.com/vuetifyjs/vuetify/issues/22976)) ([962cda0](https://github.com/vuetifyjs/vuetify/commit/962cda09e4ef91cdfbc57476a5b5ac7f4076b436))
* **VDateInput:** do not ignore the first click when actions are visible ([7fb5ef8](https://github.com/vuetifyjs/vuetify/commit/7fb5ef8357576de3aea0127e95ffa7b3bd8115e0))
* **VOtpInput:** move focus correctly in RTL mode ([f0145aa](https://github.co
… (truncated, see release page)

#### v4.1.2 (2026-06-16)
### :wrench: Bug Fixes

* **theme:** async transition should return a Promise ([904f949](https://github.com/vuetifyjs/vuetify/commit/904f94956d671b2cbd8ce3f975aee2b63538771a)), closes [#22900](https://github.com/vuetifyjs/vuetify/issues/22900)
* **utilites:** merge height values into single group ([ff6e4e4](https://github.com/vuetifyjs/vuetify/commit/ff6e4e4169e0ad1435aef67da5f91cc4d33d4b44)), closes [#22916](https://github.com/vuetifyjs/vuetify/issues/22916)
* **VDialog:** clear inline styles when enabling fullscreen mode ([ea29378](https://github.com/vuetifyjs/vuetify/commit/ea293786199d5ce5711bf98354cd473eedaa64f9)), closes [#22926](https://github.com/vuetifyjs/vuetify/issues/22926)
* **VOverlay:** static location should snap to edges using CSS ([#22921](https://github.com/vuetifyjs/vuetify/issues/22921)) ([4fc3c8e](https://github.com/vuetifyjs/vuetify/commit/4fc3c8ebce1b3ffe01c6f28477d20ddb4ace0394)), closes [#22911](https://github.com/vuetifyjs/vuetify/issues/22911)
* **VOverlay:** do not clear position when closing ([923b3b6](https://github.com/vuetifyjs/vuetify/commit/923b3b6d3639e237fdbf6af3e96e0e73e0344377)), closes [#22930](https://github.com/vuetifyjs/vuetify/issues/22930)
* **VOverlay:** keep overlay attached with iOS keyboard open ([#22923](https://github.com/vuetifyjs/vuetify/issues/22923)) ([2e51298](https://github.com/vuetifyjs/vuetify/commit/2e51298132359f772fe50a42fecf851c27e5bfac)), closes [#22376](https://github.com/vuetifyjs/vuetify/issues/22376)

… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.1...v4.1.4

## 2026-07-08 03:02:13

- `vuetify` 4.1.4 → 4.1.1

### vuetify 4.1.4 → 4.1.1

No matching GitHub releases found for the span — diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.4...v4.1.1

## 2026-07-08 02:47:57

- `vuetify` 4.1.1 → 4.1.4

### vuetify 4.1.1 → 4.1.4

#### v4.1.4 (2026-07-07)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **date:** correct locale on StringDateAdapter ([83ed8d4](https://github.com/vuetifyjs/vuetify/commit/83ed8d49b53c0f924f7047bd7c31b6523b5a2fe2))
* **theme:** provideTheme current should use computedThemes ([#22987](https://github.com/vuetifyjs/vuetify/issues/22987)) ([998fe6a](https://github.com/vuetifyjs/vuetify/commit/998fe6a8815d65982f45b5139d8a3fef6ab55b6e)), closes [#22986](https://github.com/vuetifyjs/vuetify/issues/22986)
* **VDateInput:** do not fill range on blur ([b7569fe](https://github.com/vuetifyjs/vuetify/commit/b7569fe4845502c0c0d485382773f6ea9ee7085b)), closes [#22984](https://github.com/
… (truncated, see release page)

#### v4.1.3 (2026-07-02)
### :wrench: Bug Fixes

* **rounded:** translate `2xl`, `3xl`, etc. to classes ([0ea03f4](https://github.com/vuetifyjs/vuetify/commit/0ea03f4c2297081fbb558822b6716f0e63442a1f)), closes [#22978](https://github.com/vuetifyjs/vuetify/issues/22978)
* **VAutocomplete:** don't trigger keydown listener during IME composition ([#22974](https://github.com/vuetifyjs/vuetify/issues/22974)) ([c1ef7fa](https://github.com/vuetifyjs/vuetify/commit/c1ef7fa05836b6f8afc4227306b6cb5468ab3fd9))
* **VDataTable:** keep rows visible after hiding a column with a custom filter ([#22971](https://github.com/vuetifyjs/vuetify/issues/22971)) ([aea8e77](https://github.com/vuetifyjs/vuetify/commit/aea8e77e6c5482d3ece15200916f0be06aa77261)), closes [#22863](https://github.com/vuetifyjs/vuetify/issues/22863)
* **VDataTable:** apply text-align to columns with align 'start' ([02f5f81](https://github.com/vuetifyjs/vuetify/commit/02f5f810ea470af0d579311462280dd91b4957b4)), closes [#22979](https://github.com/vuetifyjs/vuetify/issues/22979)
* **VDateInput:** derive display format from date adapter locale ([#22976](https://github.com/vuetifyjs/vuetify/issues/22976)) ([962cda0](https://github.com/vuetifyjs/vuetify/commit/962cda09e4ef91cdfbc57476a5b5ac7f4076b436))
* **VDateInput:** do not ignore the first click when actions are visible ([7fb5ef8](https://github.com/vuetifyjs/vuetify/commit/7fb5ef8357576de3aea0127e95ffa7b3bd8115e0))
* **VOtpInput:** move focus correctly in RTL mode ([f0145aa](https://github.co
… (truncated, see release page)

#### v4.1.2 (2026-06-16)
### :wrench: Bug Fixes

* **theme:** async transition should return a Promise ([904f949](https://github.com/vuetifyjs/vuetify/commit/904f94956d671b2cbd8ce3f975aee2b63538771a)), closes [#22900](https://github.com/vuetifyjs/vuetify/issues/22900)
* **utilites:** merge height values into single group ([ff6e4e4](https://github.com/vuetifyjs/vuetify/commit/ff6e4e4169e0ad1435aef67da5f91cc4d33d4b44)), closes [#22916](https://github.com/vuetifyjs/vuetify/issues/22916)
* **VDialog:** clear inline styles when enabling fullscreen mode ([ea29378](https://github.com/vuetifyjs/vuetify/commit/ea293786199d5ce5711bf98354cd473eedaa64f9)), closes [#22926](https://github.com/vuetifyjs/vuetify/issues/22926)
* **VOverlay:** static location should snap to edges using CSS ([#22921](https://github.com/vuetifyjs/vuetify/issues/22921)) ([4fc3c8e](https://github.com/vuetifyjs/vuetify/commit/4fc3c8ebce1b3ffe01c6f28477d20ddb4ace0394)), closes [#22911](https://github.com/vuetifyjs/vuetify/issues/22911)
* **VOverlay:** do not clear position when closing ([923b3b6](https://github.com/vuetifyjs/vuetify/commit/923b3b6d3639e237fdbf6af3e96e0e73e0344377)), closes [#22930](https://github.com/vuetifyjs/vuetify/issues/22930)
* **VOverlay:** keep overlay attached with iOS keyboard open ([#22923](https://github.com/vuetifyjs/vuetify/issues/22923)) ([2e51298](https://github.com/vuetifyjs/vuetify/commit/2e51298132359f772fe50a42fecf851c27e5bfac)), closes [#22376](https://github.com/vuetifyjs/vuetify/issues/22376)

… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.1...v4.1.4

## 2026-07-07 20:25:48

- `vuetify` 4.1.1 installed, 4.1.4 available on npm

### vuetify — 4.1.4 available (running 4.1.1)

#### v4.1.4 (2026-07-07)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)**
>
> Even if you look with optimism into the future (despite the sad economic reality), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **date:** correct locale on StringDateAdapter ([83ed8d4](https://github.com/vuetifyjs/vuetify/commit/83ed8d49b53c0f924f7047bd7c31b6523b5a2fe2))
* **theme:** provideTheme current should use computedThemes ([#22987](https://github.com/vuetifyjs/vuetify/issues/22987)) ([998fe6a](https://github.com/vuetifyjs/vuetify/commit/998fe6a8815d65982f45b5139d8a3fef6ab55b6e)), closes [#22986](https://github.com/vuetifyjs/vuetify/issues/22986)
* **VDateInput:** do not fill range on blur ([b7569fe](https://github.com/vuetifyjs/vuetify/commit/b7569fe4845502c0c0d485382773f6ea9ee7085b)), closes [#22984](https://github.com/
… (truncated, see release page)

#### v4.1.3 (2026-07-02)
### :wrench: Bug Fixes

* **rounded:** translate `2xl`, `3xl`, etc. to classes ([0ea03f4](https://github.com/vuetifyjs/vuetify/commit/0ea03f4c2297081fbb558822b6716f0e63442a1f)), closes [#22978](https://github.com/vuetifyjs/vuetify/issues/22978)
* **VAutocomplete:** don't trigger keydown listener during IME composition ([#22974](https://github.com/vuetifyjs/vuetify/issues/22974)) ([c1ef7fa](https://github.com/vuetifyjs/vuetify/commit/c1ef7fa05836b6f8afc4227306b6cb5468ab3fd9))
* **VDataTable:** keep rows visible after hiding a column with a custom filter ([#22971](https://github.com/vuetifyjs/vuetify/issues/22971)) ([aea8e77](https://github.com/vuetifyjs/vuetify/commit/aea8e77e6c5482d3ece15200916f0be06aa77261)), closes [#22863](https://github.com/vuetifyjs/vuetify/issues/22863)
* **VDataTable:** apply text-align to columns with align 'start' ([02f5f81](https://github.com/vuetifyjs/vuetify/commit/02f5f810ea470af0d579311462280dd91b4957b4)), closes [#22979](https://github.com/vuetifyjs/vuetify/issues/22979)
* **VDateInput:** derive display format from date adapter locale ([#22976](https://github.com/vuetifyjs/vuetify/issues/22976)) ([962cda0](https://github.com/vuetifyjs/vuetify/commit/962cda09e4ef91cdfbc57476a5b5ac7f4076b436))
* **VDateInput:** do not ignore the first click when actions are visible ([7fb5ef8](https://github.com/vuetifyjs/vuetify/commit/7fb5ef8357576de3aea0127e95ffa7b3bd8115e0))
* **VOtpInput:** move focus correctly in RTL mode ([f0145aa](https://github.co
… (truncated, see release page)

#### v4.1.2 (2026-06-16)
### :wrench: Bug Fixes

* **theme:** async transition should return a Promise ([904f949](https://github.com/vuetifyjs/vuetify/commit/904f94956d671b2cbd8ce3f975aee2b63538771a)), closes [#22900](https://github.com/vuetifyjs/vuetify/issues/22900)
* **utilites:** merge height values into single group ([ff6e4e4](https://github.com/vuetifyjs/vuetify/commit/ff6e4e4169e0ad1435aef67da5f91cc4d33d4b44)), closes [#22916](https://github.com/vuetifyjs/vuetify/issues/22916)
* **VDialog:** clear inline styles when enabling fullscreen mode ([ea29378](https://github.com/vuetifyjs/vuetify/commit/ea293786199d5ce5711bf98354cd473eedaa64f9)), closes [#22926](https://github.com/vuetifyjs/vuetify/issues/22926)
* **VOverlay:** static location should snap to edges using CSS ([#22921](https://github.com/vuetifyjs/vuetify/issues/22921)) ([4fc3c8e](https://github.com/vuetifyjs/vuetify/commit/4fc3c8ebce1b3ffe01c6f28477d20ddb4ace0394)), closes [#22911](https://github.com/vuetifyjs/vuetify/issues/22911)
* **VOverlay:** do not clear position when closing ([923b3b6](https://github.com/vuetifyjs/vuetify/commit/923b3b6d3639e237fdbf6af3e96e0e73e0344377)), closes [#22930](https://github.com/vuetifyjs/vuetify/issues/22930)
* **VOverlay:** keep overlay attached with iOS keyboard open ([#22923](https://github.com/vuetifyjs/vuetify/issues/22923)) ([2e51298](https://github.com/vuetifyjs/vuetify/commit/2e51298132359f772fe50a42fecf851c27e5bfac)), closes [#22376](https://github.com/vuetifyjs/vuetify/issues/22376)

… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.1...v4.1.4

## 2026-07-02 18:17:05

- `vuetify` 4.1.1 installed, 4.1.3 available on npm

### vuetify — 4.1.3 available (running 4.1.1)

#### v4.1.3 (2026-07-02)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)** | **[Sponsor via GitHub](https://github.com/sponsors/johnleider)**
>
> Even if you look with optimism into the future (despite obvious economic signals), it is not responsible to keep your largest open source dependency in this poor financial state. Vuetify is on the borrowed time - if anything happens to maintainers primary employment, they are more likely to drop off.
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort is appreciated.
>
> Thank you.

---

### :wrench: Bug Fixes

* **rounded:** translate `2xl`, `3xl`, etc. to classes ([0ea03f4](https://github.com/vuetifyjs/vuetify/commit/0ea03f4c2297081fbb558822b6716f0e63442a1f)), closes [#22978](https://github.com/vuetifyjs/vuetify/issues/22978)
* **VAutocomplete:** don't trigger keydown listener during IME composition ([#22974](https://github.com/vuetifyjs/vuetify/issues/22974)) ([c1ef7fa](https://github.com/vuetifyjs/vuetify/commit/c1ef7fa05836b6f8afc4227306b6cb5468ab3fd9))
* **VDataTable:** keep rows visible after hiding a column with a custom filter ([#22971](
… (truncated, see release page)

#### v4.1.2 (2026-06-16)
### :wrench: Bug Fixes

* **theme:** async transition should return a Promise ([904f949](https://github.com/vuetifyjs/vuetify/commit/904f94956d671b2cbd8ce3f975aee2b63538771a)), closes [#22900](https://github.com/vuetifyjs/vuetify/issues/22900)
* **utilites:** merge height values into single group ([ff6e4e4](https://github.com/vuetifyjs/vuetify/commit/ff6e4e4169e0ad1435aef67da5f91cc4d33d4b44)), closes [#22916](https://github.com/vuetifyjs/vuetify/issues/22916)
* **VDialog:** clear inline styles when enabling fullscreen mode ([ea29378](https://github.com/vuetifyjs/vuetify/commit/ea293786199d5ce5711bf98354cd473eedaa64f9)), closes [#22926](https://github.com/vuetifyjs/vuetify/issues/22926)
* **VOverlay:** static location should snap to edges using CSS ([#22921](https://github.com/vuetifyjs/vuetify/issues/22921)) ([4fc3c8e](https://github.com/vuetifyjs/vuetify/commit/4fc3c8ebce1b3ffe01c6f28477d20ddb4ace0394)), closes [#22911](https://github.com/vuetifyjs/vuetify/issues/22911)
* **VOverlay:** do not clear position when closing ([923b3b6](https://github.com/vuetifyjs/vuetify/commit/923b3b6d3639e237fdbf6af3e96e0e73e0344377)), closes [#22930](https://github.com/vuetifyjs/vuetify/issues/22930)
* **VOverlay:** keep overlay attached with iOS keyboard open ([#22923](https://github.com/vuetifyjs/vuetify/issues/22923)) ([2e51298](https://github.com/vuetifyjs/vuetify/commit/2e51298132359f772fe50a42fecf851c27e5bfac)), closes [#22376](https://github.com/vuetifyjs/vuetify/issues/22376)

… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.1...v4.1.3

## 2026-06-16 23:03:25

- `vuetify` 4.1.1 installed, 4.1.2 available on npm

### vuetify — 4.1.2 available (running 4.1.1)

#### v4.1.2 (2026-06-16)
> [!IMPORTANT]
> Vuetify Needs Your Support! The OpenCollective funds dried up. We are currently **unable to compensate our contributors** for their continued work on the framework and the ecosystem tools.
>
> If Vuetify is part of your stack, please consider sponsoring the project so we can continue delivering updates and fixes.
>
> **[Sponsor via Open Collective](https://opencollective.com/vuetify)** | **[Sponsor via GitHub](https://github.com/sponsors/johnleider)**
>
> You might see the phase of changes is surprisingly high, but it is not really a good sign. Vuetify is on borrowed time - an informal debt to maintainers - if anything happens (economic conditions worsen) they are more likely to drop off as community signal is "nobody cares enough to reward hard work done here".
>
> Every contribution helps us keep Vuetify alive and signals to maintainers that their effort means something.
>
> Thank you.

---

### :wrench: Bug Fixes

* **theme:** async transition should return a Promise ([904f949](https://github.com/vuetifyjs/vuetify/commit/904f94956d671b2cbd8ce3f975aee2b63538771a)), closes [#22900](https://github.com/vuetifyjs/vuetify/issues/22900)
* **utilites:** merge height values into single group ([ff6e4e4](https://github.com/vuetifyjs/vuetify/commit/ff6e4e4169e0ad1435aef67da5f91cc4d33d4b44)), closes [#22916](https://github.com/vuetifyjs/vuetify/issues/22916)
* **VDialog:** clear inline styles when enabling fullscreen mode ([ea29378](https://github.co
… (truncated, see release page)

Full diff: https://github.com/vuetifyjs/vuetify/compare/v4.1.1...v4.1.2

## 2026-06-11 02:51:10

- `roboto-fontface` 0.10.0 (baseline)
- `vuetify` 4.1.1 (baseline)
- `webfontloader` 1.6.28 (baseline)
- `vite-plugin-vuetify` 2.1.3 (baseline)
- `@mdi/font` 7.4.47 (baseline)

