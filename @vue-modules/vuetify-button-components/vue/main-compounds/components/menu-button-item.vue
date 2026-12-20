<template>
    <v-list-item @click="handleClick" @dblclick="handleDoubleClick" :disabled="item.disabled" :style="{ backgroundColor }">
        <template v-slot:prepend>
            <v-icon :icon="item.icon"></v-icon>
        </template>
        <v-list-item-title>{{ item.title }}</v-list-item-title>
        <v-list-item-subtitle class="pt-1">{{ item.subtitle }}</v-list-item-subtitle>
    </v-list-item>
</template>

<script setup>
import { reactive, computed } from "vue";
import { useKeyboardControll } from "@/keyboard/keyboardControll.mjs";
import { useTheme } from "vuetify";
const theme = useTheme();

const props = defineProps({
    item: {
        type: Object,
        required: true,
    },
    color: {
        type: String,
        default: "primary",
    },
});

const emit = defineEmits(["click", "dblclick"]);

function handleClick(event = {}) {
    emit("click", event, props.item.value);
}

function handleDoubleClick(event = {}) {
    emit("dblclick", event, props.item.value);
}

const data = reactive({
    highlighted: false,
    focused: false,
});

const backgroundColor = computed(() => {
    if (props.item.selected) return theme.current.value.colors.primary;
    if (props.item.disabled) return theme.current.value.colors.disabled;
    if (data.focused) return theme.current.value.colors.focused;
    if (data.highlighted) return theme.current.value.colors.highlighted;
    return theme.current.value.colors[props.color];
});

const { onInput } = useKeyboardControll();
onInput(
    () => props.item.title || props.item.tooltip || "",
    () => props.item.icon || "mdi-menu-right",
    ({ highlighted, focused }) => {
        if (props.item.disabled) {
            data.highlighted = false;
            data.focused = false;
            return null;
        }
        data.highlighted = highlighted;
        data.focused = focused;
    },
    ({ event }) => {
        if (props.item.disabled) return null;
        handleClick(event);
    },
);
</script>
