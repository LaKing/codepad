// @DOC Viewport-aware positioning and opening of the shared context menu state.
/* global document window requestAnimationFrame */
import { nextTick } from "vue";

// Viewport-aware positioning for the context menu. Every opening path (the plugin's
// right-click handler and useContextMenu().showContextMenu) anchors at the click point and the
// menu renders down-and-right from there; near the bottom or right edge of the viewport the menu
// would clip. We flip across the click point when there isn't enough room.
//
// Two-phase approach to avoid a visible reposition flash:
//   1. estimatePosition() runs before show; cheap, no DOM, uses item count
//      × estimated row height and a baseline width. Gets the common case
//      (item-count ≤ viewport) right immediately.
//   2. refinePosition() runs after the menu has rendered, measures the
//      actual `.context-menu-list` bounding rect, and corrects only if
//      the real menu still overflows. This catches edge cases where
//      labels wrap or render taller than the estimate.

const ITEM_ROW_PX = 48; // v-list-item default density height
const LIST_PADDING_PX = 32; // top + bottom .context-menu-list padding
const MIN_MENU_WIDTH_PX = 200;
const VIEWPORT_MARGIN_PX = 8;

function clampToViewport(x, y, w, h) {
    const vpW = window.innerWidth;
    const vpH = window.innerHeight;
    // Flip vertically across the click point when there isn't enough room
    // below — anchoring `y` to the BOTTOM of the menu (so it grows upward).
    if (y + h > vpH - VIEWPORT_MARGIN_PX) y = Math.max(VIEWPORT_MARGIN_PX, y - h);
    if (x + w > vpW - VIEWPORT_MARGIN_PX) x = Math.max(VIEWPORT_MARGIN_PX, x - w);
    // Final clamp in case the menu is taller/wider than the viewport.
    if (y + h > vpH - VIEWPORT_MARGIN_PX) y = Math.max(VIEWPORT_MARGIN_PX, vpH - h - VIEWPORT_MARGIN_PX);
    if (x + w > vpW - VIEWPORT_MARGIN_PX) x = Math.max(VIEWPORT_MARGIN_PX, vpW - w - VIEWPORT_MARGIN_PX);
    return { x, y };
}

function estimatePosition(clickX, clickY, itemCount) {
    const estH = Math.max(1, itemCount) * ITEM_ROW_PX + LIST_PADDING_PX;
    return clampToViewport(clickX, clickY, MIN_MENU_WIDTH_PX, estH);
}

async function refinePosition(state) {
    await nextTick();
    // rAF lets Vuetify's overlay mount + paint so getBoundingClientRect
    // reflects the real menu, not a stale value.
    requestAnimationFrame(() => {
        const el = document.querySelector(".context-menu-list");
        if (!el) return;
        const rect = el.getBoundingClientRect();
        // Re-clamp from the original click point so the menu doesn't drift
        // further away on each measurement pass.
        const { x, y } = clampToViewport(state._anchorX, state._anchorY, rect.width, rect.height);
        if (state.x !== x) state.x = x;
        if (state.y !== y) state.y = y;
    });
}

// Show `items` at the click point (x, y) on the plugin's reactive state. Phase 1 estimates the
// position before show so the first render already lands on a viewport-safe spot; phase 2
// refines after the menu has actually rendered (long labels, wrapped text).
export function openMenuAt(state, x, y, items) {
    state._anchorX = x;
    state._anchorY = y;
    state.items = items;
    const pos = estimatePosition(x, y, items.length);
    state.x = pos.x;
    state.y = pos.y;
    state.show = true;
    refinePosition(state);
}
