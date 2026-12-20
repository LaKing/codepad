# vuetify - Vuetify 3 Material Design Integration

Initializes and configures Vuetify 3 as the UI component library for the Vue application.

## Configuration

The Vuetify instance (`vue/plugins/vuetify.mjs`) is created with:
- **Themes** - Imported from the `vuetify-themes` module's theme-compounds. Default theme restored by getStoredTheme: parent-domain cookie first, then instance-tagged local storage.
- **Locale** - Supports `en` and `hu` with Vuetify's built-in locale messages. Active locale is ß.lang, derived from the per-language build LANG with the framework fallback.
- **Icons** - Material Design Icons loaded via `@mdi/font/css/materialdesignicons.css`

## Font Loading

`vue/plugins/webfontloader.mjs` asynchronously loads the Roboto font family (weights 100-900) via the `webfontloader` package from Google Fonts.

## Thread

Loads in the `builder` thread via `module@builder.mjs`.

## Dependencies

- `vuetify-themes` module for theme definitions
- `@mdi/font` package for Material Design Icons
- `webfontloader` package for Roboto font

## Key Files

- `vue/plugins/vuetify.mjs` - Vuetify instance creation with themes, locale, icons
- `vue/plugins/webfontloader.mjs` - Roboto font async loader
- `module@builder.mjs` - Builder thread entry point
