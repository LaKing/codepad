# context-menu - Right-Click Context Menu System

Provides a custom right-click context menu with directive-based registration and composable API.

## v-cmd Directive

Attaches context menu items to any element. Menu functions are lazy-evaluated on right-click, not on mount.

```vue
<div v-cmd="[{ title: 'Copy', icon: 'mdi-content-copy', onClick: handleCopy }]">
    Right-click me
</div>
```

Accepts arrays, functions (including async), computed refs, or reactive values.

## useContextMenu() Composable

Injected via provide/inject. Returns:
- **showContextMenu(x, y, items)** - Opens the menu at the click point (`event.clientX`, `event.clientY`) with the same viewport clamping (flip/clamp near the edges) and focus restore as a right-click handled by the global handler.
- **hideContextMenu(items?)** - Closes the menu. Without an argument it closes whatever is showing. With the `items` array you passed to `showContextMenu`, it closes only while that list is still the one showing: the menu state is shared by the whole app, so a caller that closes "its" menu on its own schedule (the timeline closes on every render) does not close a menu someone else opened meanwhile. Any argument counts as that token, so do not bind `hideContextMenu` directly as an event handler (`@click="hideContextMenu"` would pass the event and close nothing); wrap it: `@click="() => hideContextMenu()"`.
- **getContextMenu(element)** - Walks up the DOM tree to find the nearest registered menu
- **registerContextMenu(element, items)** / **unregisterContextMenu(element)**
- **getSelectedText()** / **copyToClipboard(text)** - Text selection and clipboard helpers
- **createCopyMenuItem(text?)** - Generates a "Copy" menu item for selected text
- **addCopyToItems(items)** - Prepends a copy item to existing menu items

### Focus after closing

Only the latest menu opening can restore focus. This rule applies to right-clicks and `showContextMenu`. If another menu opens during `onClick` or `onSubmit`, the earlier action finishes without moving focus or clearing the newer menu's focus target.

The menu restores focus after the action ends. The target is the element that had focus before the menu opened. If that element belonged to a previous menu, the new menu inherits its target. A field or dialog that receives focus during the action keeps it.

## Menu Items Format

```javascript
{ label: "Action", title: "Tooltip", icon: "mdi-icon", onClick: async () => {} }
```

Labels, icons, and titles can be async functions resolved at display time.

Optional fields:

- **divider: true** — renders a separator rule instead of a clickable entry.
- **disabled: true** — a regular entry shown greyed out and not clickable: an action that exists
  but does not apply now (e.g. the collection view's Archive menu), so the menu never comes up empty.
  A function is also accepted: the open menu calls it during render, so the entry follows the reactive
  state it reads. Use it when that state can change while the menu is open (the other fields are read once, at right-click time).
- **header: true** — renders a non-clickable section title (`v-list-subheader`, theme
  colours) instead of an entry; `label` is the text and `icon` is optional. Clicking it
  runs no action (like any click in the document, it closes the menu through the plugin's
  document click handler). Example: `{ header: true, label:
  "2026-11-25 14:30", icon: "mdi-clock-outline" }`.
- **color** — a CSS colour applied to the entry's prepend icon, turning it
  into a coloured swatch (e.g. `{ icon: "mdi-circle", color: "#E53935" }`).
- **children** — an array of sub-items. An entry with `children` renders as a
  submenu parent (chevron on the right) that opens a nested flyout on hover;
  the parent itself runs no action. Children use the same item format and may
  nest `color`/`icon`/`onClick`.
- **input: true** — renders an inline `v-text-field` (auto-focused and selected on open) with a submit arrow button; supports `type` (`"text"` / `"number"`), `label` (placeholder), `icon`, `value`, `min`, `max`, and `onSubmit(rawValue)` (called on Enter or submit click; Escape closes the menu).

```javascript
{
    label: "Highlight", icon: "mdi-palette",
    children: [
        { label: "Red",   icon: "mdi-circle", color: "#E53935", onClick: () => set("red") },
        { label: "Clear", icon: "mdi-circle-off-outline",       onClick: () => set("") },
    ],
}
```

These fields are additive — entries without them render exactly as before.

## Renderer

The plugin is installed in every frontend build, but the menu shows only where a root component renders `ContextMenuComponent`. The usual way is to render every export of `@/application-components.mjs`, as the admin's `Index.vue` does. On a page without a mounted renderer the global handler does nothing and the browser's native menu opens, so native copy and paste stay available there. The browser scenario `native-menu-fallback` checks both cases.

## Opting Out: `data-own-contextmenu`

The plugin listens for `contextmenu` on the whole `document` and opens its own menu
(at least "Refresh") for every right-click. A component that builds its own menu items
from what was clicked (the D3 timeline does: clicked time, clicked item) marks its
container with the `data-own-contextmenu` attribute:

```vue
<div data-own-contextmenu @contextmenu.prevent="onRightClick" />
```

```javascript
function onRightClick(event) {
    showContextMenu(event.clientX, event.clientY, [{ header: true, label: "Section" }, { label: "Action", onClick }]);
}
```

When the right-click target is inside such an element (`closest("[data-own-contextmenu]")`),
the global handler returns at once and does nothing. The owner is then responsible for
both halves: calling `preventDefault()` (otherwise the browser's native menu opens) and
opening the framework menu through `useContextMenu().showContextMenu`, so there is still
exactly one, themed menu. The check is a DOM lookup on purpose, not
`event.defaultPrevented`: whether the owner's listener ran before the document listener
depends on registration order. Code editors (`.cm-editor`) stand aside the same way and
keep the native menu. Implementation: `vue/main-compounds/plugins/ownContextMenu.mjs`.

## Theme Integration

The menu renderer uses Vuetify theme CSS variables for its surface, text,
border, hover, and active states. This keeps the menu readable when switching
between light, dark, cobalt, and other installed themes.

## Key Files

- `vue/useContextMenu.mjs` - Composable with clipboard and menu state
- `vue/main-compounds/directives/ContextMenuDirective.mjs` - `v-cmd` directive
- `vue/main-compounds/components/ContextMenuComponent.vue` - Menu renderer
- `vue/main-compounds/plugins/ContextMenuPlugin.mjs` - Global right-click handler and shared state
- `vue/main-compounds/plugins/menuPosition.mjs` - Viewport clamping used by every opening path
- `vue/main-compounds/plugins/menuFocus.mjs` - Which opening gives the focus back, and to which element
- `vue/main-compounds/plugins/ownContextMenu.mjs` - The `data-own-contextmenu` opt-out check

The global ContextMenu wrapper uses script setup to register its imported component.
