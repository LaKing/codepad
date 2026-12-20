# keyboard - Keyboard Shortcut System

Text-matching keyboard control system activated by double-pressing Ctrl/Cmd.

## How It Works

1. Double-press Ctrl or Cmd (within 500ms) to enter control mode
2. An overlay dialog appears at the top of the screen
3. Type to filter - all registered items are matched against typed text (normalized, accent-insensitive)
4. Matching items highlight in the UI; Tab/Shift+Tab cycles through multiple matches
5. Press Enter to execute the focused match; Escape to cancel

## Store: `useKeyboardControll`

Pinia store (`"keyboardControll"`) managing input state and handler registration.

### State
- `ctl` - Boolean, whether control mode is active
- `str` - Current typed key sequence
- `txt` / `icon` - Display text and icon of the focused match
- `cycleInfo` - "N / M" string when multiple matches exist

### Key Method
- **onInput(txt, icon, updateHandler, confirmHandler)** - Registers a keyboard-matchable item. `updateHandler` receives `{ highlighted, focused }` state. `confirmHandler` is called on Enter. Auto-cleans up on component unmount. Returns manual cleanup function.

## Overlay Component

`KeyboardInputDialog.vue` renders the floating input card. Shows typed text, matched item preview with icon, and cycle info. Listens to global `keydown` events.

## Key Files

- `vue/keyboardControll.mjs` - Pinia store with matching logic
- `vue/KeyboardInputDialog.vue` - Overlay UI component
