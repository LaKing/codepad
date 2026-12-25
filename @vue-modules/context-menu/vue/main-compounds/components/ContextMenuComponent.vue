<template>
    <v-menu v-model="state.show" absolute :style="{ left: state.x + 'px', top: state.y + 'px' }" :close-on-content-click="false" min-width="200">
        <v-list class="context-menu-list" style="min-width: 200px">
            <template v-for="(item, i) in state.items" :key="i">
                <!-- Separator row: items flagged `{ divider: true }` render as a
                     rule instead of a clickable entry (used to group sections). -->
                <v-divider v-if="item && item.divider" class="context-menu-divider" />

                <!-- Header row: items flagged `{ header: true, label, icon? }` render as a
                     non-interactive section title (e.g. a timeline's clicked timestamp).
                     No @click: it must stay before the clickable branches below. -->
                <v-list-subheader v-else-if="item.header" class="context-menu-header">
                    <v-icon v-if="resolvedIcons[i]" :icon="resolvedIcons[i]" size="small" class="mr-2" />
                    {{ resolvedLabels[i] }}
                </v-list-subheader>

                <!-- Inline input row: `{ input: true, type?, label?, value?, min?, max?, icon?, onSubmit }`. -->
                <div v-else-if="item.input" class="context-menu-input d-flex align-center ga-1 px-2 py-1" @click.stop @mousedown.stop>
                    <v-text-field
                        :ref="(el) => setInputRef(i, el)"
                        v-model="inputValues[i]"
                        :type="item.type || 'text'"
                        :min="item.min"
                        :max="item.max"
                        :placeholder="resolvedLabels[i]"
                        :prepend-inner-icon="resolvedIcons[i] || undefined"
                        density="compact"
                        variant="outlined"
                        hide-details
                        single-line
                        class="context-menu-text-field"
                        @keydown.enter.prevent="onInputSubmit(item, i)"
                        @keydown.escape.prevent="closeMenu"
                    />
                    <v-btn icon variant="text" density="compact" size="small" @click.stop="onInputSubmit(item, i)">
                        <v-icon size="18">mdi-arrow-right</v-icon>
                    </v-btn>
                </div>

                <!-- Submenu parent: items with a `children` array open a nested
                     flyout on hover instead of running an action. -->
                <v-list-item
                    v-else-if="item.children && item.children.length"
                    class="context-menu-item"
                    :prepend-icon="item.color ? undefined : resolvedIcons[i]"
                    :title="resolvedTitles[i]"
                >
                    <template v-if="item.color" #prepend>
                        <v-icon :icon="resolvedIcons[i] || 'mdi-circle'" :color="item.color" />
                    </template>
                    <v-list-item-title>{{ resolvedLabels[i] }}</v-list-item-title>
                    <template #append>
                        <v-icon icon="mdi-chevron-right" size="small" />
                    </template>
                    <v-menu activator="parent" submenu open-on-hover :close-on-content-click="true">
                        <v-list class="context-menu-list" style="min-width: 180px">
                            <v-list-item
                                v-for="(child, ci) in item.children"
                                :key="'child-' + ci"
                                @click="onItemClick(child)"
                                class="context-menu-item"
                                :prepend-icon="child.color ? undefined : child.icon"
                            >
                                <template v-if="child.color" #prepend>
                                    <v-icon :icon="child.icon || 'mdi-circle'" :color="child.color" />
                                </template>
                                <v-list-item-title>{{ child.label }}</v-list-item-title>
                            </v-list-item>
                        </v-list>
                    </v-menu>
                </v-list-item>

                <!-- Regular entry. `item.color` tints the prepend icon (a
                     coloured swatch); otherwise the plain icon is shown.
                     `item.disabled` lists an action that exists but does not apply now. -->
                <v-list-item
                    v-else
                    @click="onItemClick(item)"
                    :disabled="isDisabled(item)"
                    class="context-menu-item"
                    :prepend-icon="item.color ? undefined : resolvedIcons[i]"
                    :title="resolvedTitles[i]"
                >
                    <template v-if="item.color" #prepend>
                        <v-icon :icon="resolvedIcons[i] || 'mdi-circle'" :color="item.color" />
                    </template>
                    <v-list-item-title>{{ resolvedLabels[i] }}</v-list-item-title>
                </v-list-item>
            </template>
        </v-list>
    </v-menu>
</template>

<script setup>
/* global window */
import { inject, ref, watch, nextTick, onMounted, onBeforeUnmount } from "vue";

const state = inject("contextMenuState");
const menuFocus = inject("contextMenuFocus", null);

// The global right-click handler replaces the native menu only while a renderer is mounted.
onMounted(() => (state.hosts += 1));
onBeforeUnmount(() => (state.hosts -= 1));

const resolvedLabels = ref([]);
const resolvedIcons = ref([]);
const resolvedTitles = ref([]);
const inputValues = ref([]);
const inputRefs = new Map();

function setInputRef(index, el) {
    if (el) inputRefs.set(index, el);
    else inputRefs.delete(index);
}
  
async function resolveProperty(property) {
    if (typeof property === "function") {
        try {
            return await property();
        } catch (error) {
            console.error('Error resolving menu property:', error);
            return 'Error';
        }
    }
    return property || '';
}

// Watch for changes in menu items and resolve async properties
watch(() => state.items, async (newItems) => {
    if (!newItems.length) {
        resolvedLabels.value = [];
        resolvedIcons.value = [];
        resolvedTitles.value = [];
        inputValues.value = [];
        return;
    }

    inputValues.value = newItems.map((item) => (item?.input && item.value !== undefined && item.value !== null ? String(item.value) : ""));

    // Resolve all async properties in parallel
    const [labels, icons, titles] = await Promise.all([
        Promise.all(newItems.map(item => resolveProperty(item.label))),
        Promise.all(newItems.map(item => resolveProperty(item.icon))),
        Promise.all(newItems.map(item => resolveProperty(item.title)))
    ]);

    resolvedLabels.value = labels;
    resolvedIcons.value = icons;
    resolvedTitles.value = titles;

    const firstInput = newItems.findIndex((item) => item?.input);
    if (firstInput >= 0) {
        await nextTick();
        const inputEl = inputRefs.get(firstInput)?.$el?.querySelector("input");
        if (inputEl) {
            inputEl.focus();
            inputEl.select();
        }
    }
}, { immediate: true });

// The plugin reads the items once, at right-click time. A function `disabled` is read during render, so the reactive
// state it reads keeps an open entry current: a view refresh that clears and restores row state while the menu is
// open does not leave the entry disabled.
const isDisabled = (item) => (typeof item.disabled === "function" ? item.disabled() === true : item.disabled === true);

function clearInputSelection() {
    for (const comp of inputRefs.values()) {
        const inputEl = comp?.$el?.querySelector("input");
        if (!inputEl) continue;
        try {
            inputEl.setSelectionRange?.(0, 0);
        } catch {
            // type="number" inputs reject setSelectionRange in Chromium.
        }
        inputEl.blur?.();
    }
    window.getSelection?.()?.removeAllRanges?.();
}

watch(() => state.show, (shown) => {
    if (!shown) clearInputSelection();
});

// Each handler takes `restoreMenuFocus` before it awaits the action: another menu can open while the action runs.
function closeMenu() {
    const restoreMenuFocus = menuFocus?.closing();
    state.show = false;
    clearInputSelection();
    restoreMenuFocus?.();
}

async function onInputSubmit(item, index) {
    if (isDisabled(item)) return;
    const restoreMenuFocus = menuFocus?.closing();
    const raw = inputValues.value[index];
    state.show = false;
    clearInputSelection();
    if (item.onSubmit) {
        try {
            await item.onSubmit(raw);
        } catch (error) {
            console.error("Error executing menu input:", error);
        }
    }
    restoreMenuFocus?.();
}

async function onItemClick(item) {
    if (isDisabled(item)) return;
    const restoreMenuFocus = menuFocus?.closing();
    state.show = false;
    if (item.onClick) {
        try {
            await item.onClick();
        } catch (error) {
            console.error("Error executing menu action:", error);
        }
    }
    restoreMenuFocus?.();
}
</script>

<style scoped>
.context-menu-list {
    border-radius: 8px !important;
    padding: 8px !important;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15), 0 2px 4px rgba(0, 0, 0, 0.4) !important;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
    background-color: rgb(var(--v-theme-surface)) !important;
    color: rgb(var(--v-theme-on-surface)) !important;
}
.context-menu-item {
    border-radius: 4px !important;
    margin: 2px 0 !important;
    padding: 8px 12px !important;
    color: rgb(var(--v-theme-on-surface)) !important;
    transition: background-color 0.2s ease;
}
.context-menu-item:hover {
    background-color: rgba(var(--v-theme-on-surface), 0.08) !important;
}
.context-menu-item:active {
    background-color: rgba(var(--v-theme-on-surface), 0.12) !important;
}
.context-menu-header {
    min-height: 32px !important;
    padding: 4px 12px !important;
    font-weight: 500;
    color: rgba(var(--v-theme-on-surface), 0.7) !important;
    cursor: default;
    user-select: none;
}
.context-menu-divider {
    margin: 6px 4px !important;
    opacity: 0.6;
}
.context-menu-text-field {
    min-width: 120px;
    max-width: 160px;
}
</style>
