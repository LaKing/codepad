<template>
    <!-- Flat + fit so the theme cycler sits flush with the language
         cycler and the app-launcher icons in the SystemToolbar, rather
         than rendering as an elevated primary-coloured rectangle that
         stands out awkwardly next to them. -->
    <IconButton
        icon="mdi-palette"
        tooltip="¤¤&en Theme ¤¤&hu Téma ¤¤"
        flat
        fit
        @click="theme_selection"
    />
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
