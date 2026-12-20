<template>
    <v-btn @click="confirmClick" :disabled :color="buttonColor" :variant="flat ? 'text' : 'elevated'" :class="buttonClass" :style="buttonStyle" :min-width="flat ? undefined : 61" v-cmd="cmd || [{ title: translatedTooltip || translatedText, icon, onClick: handleClick }]">
        <p style="text-transform: none">
            <v-icon class="pr-1">{{ icon }}</v-icon>
        </p>
        <v-tooltip v-if="tooltip" activator="parent" location="top" open-delay="500">
            <span>{{ translatedTooltip }}</span>
        </v-tooltip>
    </v-btn>
</template>

<script setup>
import { reactive, computed } from "vue";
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
    confirm: false,
    highlighted: false,
    focused: false,
});
function handleClick(e) {
    emit("click", e);
    data.confirm = false;
}
function confirmClick(e) {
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

const translatedText = computed(() => props.text ? ß.translate(props.text) : props.text);
const translatedTooltip = computed(() => props.tooltip ? ß.translate(props.tooltip) : props.tooltip);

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

const buttonClass = computed(() => [
    props.flat ? "" : "ma-1",
    disabledButtonClass(theme.current.value, props.disabled),
]);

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
