<template>
    <v-btn @click="handleClick" :disabled :color="buttonColor" :variant="flat ? 'text' : 'elevated'" :class="buttonClass" :style="buttonStyle" :min-width="computedMinWidth" v-cmd="cmd || [{ title: translatedTooltip || translatedText, icon, onClick: handleClick }]">
        <p :class="fit ? 'fit-icon-wrapper' : ''" style="text-transform: none">
            <v-icon :class="fit ? '' : 'pr-1'">{{ icon }}</v-icon>
        </p>
        <v-tooltip v-if="tooltip" activator="parent" location="top" open-delay="500">
            <span>{{ translatedTooltip }}</span>
        </v-tooltip>
    </v-btn>
</template>
<script setup>
//import { defineProps, defineEmits } from "vue";
import { reactive, computed } from "vue";
import { useTheme } from "vuetify";
import ß from "@/boilerplate/boilerplate.mjs";
import { disabledButtonClass, disabledStyle } from "./disabled-style.mjs";
const theme = useTheme();

import { useKeyboardControll } from "@/keyboard/keyboardControll.mjs";

const props = defineProps({
    text: {
        type: String,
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
    color: {
        type: String,
        default: "primary",
    },
    flat: {
        type: Boolean,
        default: false,
    },
    // When true, the button collapses to hug the icon: no min-width, no
    // trailing padding after the glyph, no ma-1 margin. Intended for
    // toolbar strips where a grid of icons needs to sit close together
    // (app-launcher, row of controls in an AppBar) instead of each
    // getting the default 61 px minimum width that looks sparse.
    fit: {
        type: Boolean,
        default: false,
    },
    // The button's own context menu (items, or a function read at right-click time); see tick-button.vue for why not a v-cmd.
    cmd: {
        type: [Array, Function],
        default: null,
    },
});

const emit = defineEmits(["click"]);

const data = reactive({
    highlighted: false,
    focused: false,
});

const translatedText = computed(() => props.text ? ß.translate(props.text) : props.text);
const translatedTooltip = computed(() => props.tooltip ? ß.translate(props.tooltip) : props.tooltip);

const buttonColor = computed(() => {
    if (props.disabled) return undefined;
    if (data.focused) return theme.current.value.colors.focused;
    if (data.highlighted) return theme.current.value.colors.highlighted;
    if (props.flat) return undefined;
    return props.color;
});

const buttonStyle = computed(() => {
    if (!props.disabled) return {};
    return disabledStyle(theme.current.value);
});

const buttonClass = computed(() => {
    return [
        props.fit ? "px-2" : props.flat ? "" : "ma-1",
        disabledButtonClass(theme.current.value, props.disabled),
    ];
});

const computedMinWidth = computed(() => {
    if (props.fit) return 0;
    return props.flat ? undefined : 61;
});

function handleClick(event = {}) {
    emit("click", event);
}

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
        handleClick(event);
    },
);
</script>
