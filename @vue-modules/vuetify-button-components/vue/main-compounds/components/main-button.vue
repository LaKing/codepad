<template>
    <v-btn
        @click="handleClick"
        :disabled
        :color="buttonColor"
        :variant="flat ? 'text' : 'elevated'"
        :class="buttonClass"
        :style="buttonStyle"
        :min-width="flat ? undefined : 199"
        v-cmd="cmd || [{ title: translatedTooltip || translatedText, icon, onClick: handleClick }]"
    >
        <p style="text-transform: none">
            <v-icon class="pr-3">{{ icon }}</v-icon> {{ translatedText }}
        </p>
        <v-tooltip v-if="tooltip" activator="parent" location="top" open-delay="500">
            <span>{{ translatedTooltip }}</span>
        </v-tooltip>
    </v-btn>
</template>
<script setup>
import { reactive, computed } from "vue";
import { useTheme } from "vuetify";
import ß from "@/boilerplate/boilerplate.mjs";
import { disabledButtonClass, disabledStyle } from "./disabled-style.mjs";
const theme = useTheme();

import { useKeyboardControll } from "@/keyboard/keyboardControll.mjs";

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
    color: {
        type: String,
        default: "primary",
    },
    flat: {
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

const translatedText = computed(() => ß.translate(props.text));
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

const buttonClass = computed(() => [
    props.flat ? "" : "ma-1",
    disabledButtonClass(theme.current.value, props.disabled),
]);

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
