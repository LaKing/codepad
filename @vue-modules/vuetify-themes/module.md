# vuetify-themes - Theme Color Palette Definitions

Defines multiple Vuetify themes and provides UI components for theme switching.

## Available Themes

- **light** - Light mode with white backdrop
- **dark** - Dark mode
- **cobalt** - Dark variant with cobalt tones
- **daylight** - Light variant

Each theme extends a shared color base from `common.mjs` (`highlight: "#FFFF00"`) and defines custom colors:
- `backdrop` - Main background behind cards
- `zeroline` - Deepest background layer
- `shade` - Subtle background accent
- `alternative` - Secondary accent color
- `orange` - Warning/emphasis color

## Row Colour Palette

`common.mjs` also exports `rowColorsLight` and `rowColorsDark` — the named
colour palette for collection-view rows. Each token (`red`, `green`, `amber`,
`blue`, `grey`) defines a background (`rowbg-<token>`) and a matching text
colour (`rowfg-<token>`). Both maps are spread into every theme's `colors`
(light/daylight use `rowColorsLight`; dark/cobalt use `rowColorsDark`), so the
collection table can resolve a document's `_color` token to a theme-aware pair
via `theme.current.value.colors["rowbg-" + token]`.

The token *list* is mirrored on the server in
`@database-modules/database-collection-view/fun/rowColors.mjs`, which drives
the row context menu and the `Document.color` setter. **Adding a colour means
editing both files** — the palette here (bg/text per theme) and the token list
there (token + bilingual label).

## Components

### `<ThemeSelector>`
A `v-list-item` with palette icon that cycles through themes on click. Displays the current theme name. Persists selection through `vue/themeStorage.mjs`.

### `<ThemeToggleButton>`
An icon button (`mdi-palette`) that cycles themes. Compact variant of ThemeSelector for toolbars. Also persists through `vue/themeStorage.mjs`.

## Persistence

`vue/themeStorage.mjs` writes the choice to a cookie scoped to the PARENT
domain, so a switch on one subdomain applies to every app of the instance, with
`localStorage` as the per-app fallback for hosts that have no parent. The cookie
is named `"theme" + ß.INSTANCE_TAG` (instance setting, empty at the default public
port): a cookie ignores the port, so without the tag a stage instance would
follow production's theme. `localStorage` needs no tag — it is origin-scoped and
the origin carries the port.

Both components use `vue/themeSwitch.mjs`, which sets Vuetify's circular View Transition origin from the triggering pointer/element event, awaits `theme.change()`, and persists the selection through `vue/themeStorage.mjs`.

## Key Files

- `vue/theme-compounds/light.mjs` - Light theme definition
- `vue/theme-compounds/dark.mjs` - Dark theme definition
- `vue/theme-compounds/cobalt.mjs` - Cobalt theme definition
- `vue/theme-compounds/daylight.mjs` - Daylight theme definition
- `vue/common.mjs` - Shared color constants
- `vue/ThemeSelector.vue` - List-item theme switcher
- `vue/ThemeToggleButton.vue` - Icon button theme switcher

Shared light/dark palettes define highlighted/focused semantic colors, so keyboard
matches and focus remain visible in every theme; cobalt may retain its own overrides.
