# vuetify-button-components - Reusable Vuetify Button Library

Globally registered button components built on Vuetify's `v-btn`. All components integrate with the framework's keyboard control system via the `v-cmd` directive and `useKeyboardControll()` composable, supporting text-match highlighting and keyboard-driven execution.

**These button components are the recommended way to create buttons in the framework.** Using them ensures that every action in the UI is accessible via the keyboard control system (activated by double-pressing Ctrl/Cmd). Plain `v-btn` elements do not participate in keyboard control. By consistently using these components, the application remains fully keyboard-navigable without any extra wiring.

## Components

### MainButton

Standard button with icon, text, and optional tooltip. Use this for primary actions.

```vue
<MainButton text="Save" icon="mdi-content-save" tooltip="Save document" @click="save" />
<MainButton text="Export" icon="mdi-export" color="secondary" @click="exportData" />
<MainButton text="Delete" icon="mdi-delete" disabled @click="remove" />
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `text` | String | `""` | Button label (also used for keyboard text matching) |
| `icon` | String | `""` | Material Design Icon name (e.g. `mdi-save`) |
| `tooltip` | String | — | Tooltip text shown on hover; used as keyboard match fallback when `text` is empty |
| `disabled` | Boolean | `false` | Disables the button and excludes it from keyboard control |
| `color` | String | `"primary"` | Vuetify color (overridden by keyboard highlight/focus states) |
| `flat` | Boolean | `false` | Uses flat variant with no margin/min-width — for toolbar integration |
| `cmd` | Array \| Function | `null` | The button's context menu instead of the default one-entry menu; a function is read at right-click time |

**Events:** `@click`
**Min-width:** 199px (ignored when `flat`)

### IconButton

Compact icon-only button. Use this when space is limited and the icon is self-explanatory. Provide `text` or `tooltip` for keyboard matching and accessibility.

```vue
<IconButton icon="mdi-refresh" tooltip="Refresh" @click="refresh" />
<IconButton icon="mdi-pencil" text="Edit" @click="edit" />
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `text` | String | — | Hidden label used for keyboard text matching |
| `icon` | String | `""` | Material Design Icon name |
| `tooltip` | String | — | Tooltip on hover; keyboard match fallback |
| `disabled` | Boolean | `false` | Disables the button and excludes it from keyboard control |
| `color` | String | `"primary"` | Vuetify color |
| `flat` | Boolean | `false` | Uses flat variant with no margin/min-width — for toolbar integration |
| `cmd` | Array \| Function | `null` | The button's context menu instead of the default one-entry menu; a function is read at right-click time |

**Events:** `@click`
**Min-width:** 61px (ignored when `flat`)

> **Overriding the built-in right-click menu.** Each button ships a one-item
> `v-cmd` (its own action). A caller can place its **own** `v-cmd` directly on
> the component (e.g. `<IconButton v-cmd="[…]">`): Vue merges the caller's
> directive after the component's, so it wins the context-menu registry slot
> and fully replaces the default entry. No prop is needed — see the app-launcher
> for a two-action ("Open" / "Open in new window") example.

### MenuButton

Dropdown button that opens a `v-menu` with a list of `MenuButtonItem` entries. The keyboard shortcut opens the menu, then individual items can be matched by typing.

```vue
<MenuButton
    text="Actions"
    icon="mdi-dots-vertical"
    :items="[
        { title: 'Duplicate', icon: 'mdi-content-copy', value: 'duplicate' },
        { title: 'Archive', icon: 'mdi-archive', value: 'archive' },
        { title: 'Export', icon: 'mdi-export', value: 'export', subtitle: 'Download as JSON' },
    ]"
    @click="handleAction"
/>
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `text` | String | `""` | Button label and keyboard match text |
| `icon` | String | `""` | Material Design Icon name |
| `tooltip` | String | — | Tooltip on hover; keyboard match fallback |
| `disabled` | Boolean | `false` | Disables the button |
| `items` | Array | — | Array of item objects (see MenuButtonItem) |
| `color` | String | `"primary"` | Vuetify color |
| `flat` | Boolean | `false` | Uses flat variant with no margin/min-width — for toolbar integration |
| `cmd` | Array \| Function | `[]` | The button's context menu (`v-cmd` value); a function is read at right-click time |

**Events:** `@click(event, value)` — emitted when a menu item is selected, with the item's `value`

### MenuButtonItem

Individual menu list item used inside `MenuButton`. Each item registers independently with the keyboard control system.

**Item object properties:**

| Property | Type | Description |
|----------|------|-------------|
| `title` | String | Display text and keyboard match text |
| `subtitle` | String | Secondary text below the title |
| `icon` | String | Material Design Icon name |
| `value` | any | Value emitted on click |
| `disabled` | Boolean | Grays out and excludes from keyboard control |
| `selected` | Boolean | Highlights with primary color (e.g. current selection) |

**Events:** `@click(event, value)`, `@dblclick(event, value)`

### TickButton

Double-click confirmation button for destructive or irreversible actions. The first click turns the button red for 2 seconds. A second click within that window executes the action. If the timeout expires, the button resets. This prevents accidental clicks on dangerous operations.

```vue
<TickButton text="Delete" icon="mdi-delete" tooltip="Delete this document" @click="remove" />
<TickButton text="Drop Collection" icon="mdi-database-remove" color="error" @click="drop" />
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `text` | String | `""` | Button label and keyboard match text |
| `icon` | String | `""` | Material Design Icon name |
| `tooltip` | String | — | Tooltip on hover; keyboard match fallback |
| `disabled` | Boolean | `false` | Disables the button |
| `menuWhenDisabled` | Boolean | `false` | Keeps the `cmd` menu available while the primary action is disabled |
| `color` | String | `"primary"` | Vuetify color (turns red during confirmation) |
| `flat` | Boolean | `false` | Uses flat variant with no margin/min-width — for toolbar integration |
| `cmd` | Array \| Function | `null` | The button's context menu instead of the default one-entry menu; a function is read at right-click time |

**Events:** `@click`
**Min-width:** 199px (ignored when `flat`)
**Note:** Keyboard control triggers the action directly (bypasses double-click confirmation), since keyboard activation is already an intentional action.

### TickIconButton

Compact icon-only variant of TickButton. Same double-click confirmation behavior in a smaller footprint, suitable for toolbars and dense layouts.

```vue
<TickIconButton icon="mdi-trash-can" tooltip="Remove file" @click="remove" />
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `text` | String | `""` | Hidden label used for keyboard text matching |
| `icon` | String | `""` | Material Design Icon name |
| `tooltip` | String | — | Tooltip on hover; keyboard match fallback |
| `disabled` | Boolean | `false` | Disables the button |
| `color` | String | `"primary"` | Vuetify color (turns red during confirmation) |
| `flat` | Boolean | `false` | Uses flat variant with no margin/min-width — for toolbar integration |
| `cmd` | Array \| Function | `null` | The button's context menu instead of the default one-entry menu; a function is read at right-click time |

**Events:** `@click`
**Min-width:** 61px (ignored when `flat`)
**Note:** Same confirmation behavior as TickButton; keyboard control bypasses double-click.

## Keyboard Control Integration

All button components register with the framework's keyboard control system (`@vue-modules/keyboard`). This is what makes them the recommended choice over plain Vuetify buttons.

### How It Works

1. Each component calls `useKeyboardControll()` and registers via `onInput()` at mount time
2. The user activates keyboard control by double-pressing **Ctrl** (or **Cmd** on macOS) within 500ms
3. An overlay dialog appears — the user types to filter all registered actions
4. Matching buttons change color: **highlighted** for partial matches, **focused** for the active match
5. **Tab** / **Shift+Tab** cycles through multiple matches
6. **Enter** executes the focused action; **Escape** cancels
7. Registration is automatically cleaned up on component unmount

### Color State Priority

Button color follows this priority (highest to lowest):

1. **Gray** — disabled
2. **Red** — TickButton awaiting confirmation click
3. **Focused color** (`theme.colors.focused`) — keyboard-selected match
4. **Highlighted color** (`theme.colors.highlighted`) — partial keyboard match
5. **Props color** — default state

### Match Text Resolution

The keyboard system reads the current `text || tooltip || ""` and icon on each search. Menu items use `item.title || item.tooltip || ""`. The components register getters so changes after mount, such as a label loaded from a channel, are reflected without remounting. Always provide a label or tooltip so the button is reachable via keyboard.

## Why Use These Instead of Plain `v-btn`

| Feature | `MainButton` / `IconButton` / etc. | Plain `v-btn` |
|---------|-------------------------------------|----------------|
| Keyboard control | Automatic | Not available |
| `v-cmd` directive | Built-in | Manual wiring needed |
| Consistent styling | Enforced (min-width, margins, elevated) | Manual |
| Tooltip support | Built-in prop | Manual `v-tooltip` |
| Theme-aware highlight colors | Automatic | Manual |
| Destructive action safety | TickButton | Manual |

## Key Files

| File | Purpose |
|------|---------|
| `vue/main-compounds/view-components.mjs` | Global component registration |
| `vue/main-compounds/components/main-button.vue` | MainButton |
| `vue/main-compounds/components/icon-button.vue` | IconButton |
| `vue/main-compounds/components/menu-button.vue` | MenuButton |
| `vue/main-compounds/components/menu-button-item.vue` | MenuButtonItem |
| `vue/main-compounds/components/tick-button.vue` | TickButton |
| `vue/main-compounds/components/tick-icon-button.vue` | TickIconButton |

## Pitfalls

- **A custom context menu goes through the `cmd` prop, never a `v-cmd` on the component.** Every button carries its own `v-cmd` on its `v-btn`; a `v-cmd` written on the component lands on the same element, and each directive re-registers the menu when its own component re-renders. Which menu the right click finds then depends on whether the button (hover, keyboard highlight, the tick confirmation) or its parent rendered last. Pass `:cmd="itemsFunction"` (the function itself, not its result) so the menu is built from the state at the moment of the right click.
- **A natively disabled button has no context menu.** Vuetify gives it `pointer-events: none`, so the right click reaches the element behind it. A TickButton with `menuWhenDisabled` exposes its disabled state through `aria-disabled`, blocks primary activation and leaves right-click handling on the button.
