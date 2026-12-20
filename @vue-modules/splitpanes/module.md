# splitpanes - Resizable Split Panel Layouts

Wraps the `splitpanes` npm package and registers its components globally for Vue.

## Components

- **`<splitpanes>`** - Container for resizable split panels. Supports horizontal and vertical layouts.
- **`<pane>`** - Individual panel within a splitpanes container. Supports `size`, `min-size`, and `max-size` props.

## Usage

```vue
<splitpanes>
    <pane size="30">Left sidebar</pane>
    <pane>Main content</pane>
</splitpanes>
```

Uses a local CSS file (`splitpanes.css`) instead of the default package styles for custom theming.

## Key File

- `vue/main-compounds/splitpanes.mjs` - Component registration via `app.component()`
