<template>
    <v-menu v-model="data.isOpen">
        <template v-slot:activator="{ props }">
            <v-btn v-bind="props" :disabled :variant="flat ? 'text' : 'elevated'" :color="buttonColor" :class="buttonClass" :style="buttonStyle" :min-width="flat ? undefined : 199" v-cmd="cmd">
                <p style="text-transform: none">
                    <v-icon light class="pr-3">{{ icon }}</v-icon>
                    {{ text }}
                </p>
            </v-btn>
        </template>

        <v-list>
            <menu-button-item v-for="(item, i) in items" :key="i" :item="item" @click="handleItemClick" />
        </v-list>
    </v-menu>
</template>
<script setup>
import MenuButtonItem from "./menu-button-item.vue";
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
    items: {
        type: Array,
    },
    color: {
        type: String,
        default: "primary",
    },
    flat: {
        type: Boolean,
        default: false,
    },
    cmd: {
        type: [Array, Function, Object],
        default: () => [],
    },
});

const emit = defineEmits(["click"]);

import { useTheme } from "vuetify";
const theme = useTheme();

import { reactive, computed } from "vue";
const data = reactive({
    highlighted: false,
    focused: false,
    isOpen: false,
});

const handleItemClick = (event, value) => {
    emit("click", event, value);
    data.isOpen = false;
};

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
        data.isOpen = true;
        return false;
    },
);
</script>
