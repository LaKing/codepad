<template>
    <v-list-item prepend-icon="mdi-palette" @click="theme_selection" :title="theme.global.name.value"></v-list-item>
</template>

<script setup>
import { useTheme } from "vuetify";
import { switchTheme } from "@/vuetify-themes/themeSwitch.mjs";

const theme = useTheme();

// Function to cycle through the available themes
const theme_selection = (event) => {
    const themeKeys = Object.keys(theme.themes.value); // Query available themes from Vuetify
    const currentThemeIndex = themeKeys.indexOf(theme.global.name.value);
    const nextThemeIndex = (currentThemeIndex + 1) % themeKeys.length;
    return switchTheme(theme, themeKeys[nextThemeIndex], event);
};
</script>
