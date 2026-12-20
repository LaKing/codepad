<template>
    <v-btn
        @click="confirmClick"
        :disabled="disabled && !menuWhenDisabled"
        :aria-disabled="disabled || undefined"
        :color="buttonColor"
        :variant="flat ? 'text' : 'elevated'"
        :class="buttonClass"
        :style="buttonStyle"
        :min-width="flat ? undefined : 199"
        v-cmd="cmd || [{ title: translatedTooltip || translatedText, icon, onClick: handleClick }]"
    >
        <p style="text-transform: none">
            <v-icon class="pr-1">{{ icon }}</v-icon> {{ translatedText }}
        </p>
        <v-tooltip v-if="tooltip" activator="parent" location="top" open-delay="500">
            <span>{{ translatedTooltip }}</span>
        </v-tooltip>
    </v-btn>
</template>

<script setup>
import { reactive, computed, watch } from "vue";
import ß from "@/boilerplate/boilerplate.mjs";
import { disabledButtonClass, disabledStyle } from "./disabled-style.mjs";

const props = defineProps({
    text: {
        type: String,
        default: "",
    },
    icon: {
        type: String,
        default: "",
    },
    tooltip: {
        type: String,
    },
    disabled: {
        type: Boolean,
        default: false,
    },
    // The delegated context menu needs a button that still receives pointer events.
    menuWhenDisabled: Boolean,
    color: {
        type: String,
        default: "primary",
    },
    flat: {
        type: Boolean,
        default: false,
    },
    // The button's own context menu (v-cmd value: items, or a function read at right-click time). Use this instead of a
    // v-cmd on the component: that lands on the same element as the built-in one, and whichever directive updated last
    // wins, so the menu would change with every re-render of the button (hover, keyboard highlight, the tick confirmation).
    cmd: {
        type: [Array, Function],
        default: null,
    },
});
const emit = defineEmits(["click"]);

const data = reactive({
    confirm: false,
    highlighted: false,
    focused: false,
});
watch(
    () => props.disabled,
    (disabled) => {
        if (disabled) data.confirm = false;
    },
);
function handleClick(e) {
    if (props.disabled) return;
    emit("click", e);
    data.confirm = false;
}
function confirmClick(e) {
    if (props.disabled) return;
    if (!data.confirm) {
        data.confirm = true;
        setTimeout(() => {
            data.confirm = false;
        }, 2000);
        return;
    }
    emit("click", e);
    data.confirm = false;
}

import { useTheme } from "vuetify";
const theme = useTheme();

const translatedText = computed(() => ß.translate(props.text));
const translatedTooltip = computed(() => (props.tooltip ? ß.translate(props.tooltip) : props.tooltip));

const buttonColor = computed(() => {
    if (props.disabled) return undefined;
    if (data.confirm) return "red";

    if (data.focused) return theme.current.value.colors.focused;
    if (data.highlighted) return theme.current.value.colors.highlighted;
    if (props.flat) return undefined;
    return props.color;
});

const buttonStyle = computed(() => {
    if (!props.disabled) return {};
    return disabledStyle(theme.current.value);
});

const buttonClass = computed(() => [props.flat ? "" : "ma-1", disabledButtonClass(theme.current.value, props.disabled)]);

import { useKeyboardControll } from "@/keyboard/keyboardControll.mjs";

const { onInput } = useKeyboardControll();
onInput(
    () => props.text || props.tooltip || "",
    () => props.icon,
    ({ highlighted, focused }) => {
        if (props.disabled) {
            data.highlighted = false;
            data.focused = false;
            return null;
        }
        data.highlighted = highlighted;
        data.focused = focused;
    },
    ({ event }) => {
        if (props.disabled) return null;
        emit("click", event);
    },
);
</script>
