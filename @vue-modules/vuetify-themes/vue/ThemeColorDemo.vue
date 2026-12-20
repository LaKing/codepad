+
<!-- @encode skip - irrelevant content -->
<template>
    <div class="pa-4 ma-10">
        <!-- Theme Selector -->
        <v-card class="mb-6">
            <v-card-text>
                <div class="text-h6 mb-2">
                    Current Theme: {{ theme.global.name.value }} | Current Mode: {{ theme.global.current.value.dark ? "Dark" : "Light" }} | Total keys:
                    {{ Object.keys(theme.global.current.value.colors).length }}
                </div>
                <div class="d-flex flex-wrap ga-1">
                    <MainButton
                        v-for="themeName in Object.keys(theme.themes.value)"
                        :key="themeName"
                        :text="themeName"
                        :color="themeName === theme.global.name.value ? 'primary' : 'surface'"
                        @click="(event) => changeTheme(themeName, event)"
                    />
                </div>
            </v-card-text>
        </v-card>

        <!-- Color Grid -->
        <v-row>
            <v-col v-for="colorGroup in groupedColors" :key="colorGroup.base" cols="12" sm="6" md="4" lg="3">
                <v-card>
                    <div class="d-flex flex-column">
                        <!-- Base color -->
                        <div
                            class="d-flex align-center justify-center"
                            :style="{
                                height: '70px',
                                backgroundColor: colorGroup.value,
                                color: colorGroup.onValue || (theme.global.current.value.dark ? 'white' : 'black'),
                            }"
                        >
                            <div class="text-h6">{{ colorGroup.base }}{{ builtin(colorGroup.base) ? "" : " *" }}</div>
                        </div>
                        <!-- On-color variant if it exists -->
                        <div
                            v-if="colorGroup.onValue"
                            class="d-flex align-center justify-center"
                            :style="{
                                height: '30px',
                                backgroundColor: colorGroup.onValue,
                                color: theme.global.current.value.dark ? 'white' : 'black',
                            }"
                        ></div>
                    </div>
                    <v-card-text
                        class="text-center"
                        :style="{
                            height: '50px',
                            color: theme.global.current.value.dark ? 'white' : 'black',
                        }"
                    >
                        <div class="text-body-2">{{ colorGroup.onValue }} on {{ colorGroup.value }}</div>
                    </v-card-text>
                </v-card>
            </v-col>
        </v-row>
    </div>
</template>

<script setup>
import { computed } from "vue";
import { useTheme } from "vuetify";
import { switchTheme } from "@/vuetify-themes/themeSwitch.mjs";

const theme = useTheme();

const builtin = (name) =>
    ["background", "error", "info", "primary", "secondary", "success", "surface", "surface-bright", "surface-light", "surface-variant", "warning"].includes(name);

// Computed property to group colors with their 'on-' variants
const groupedColors = computed(() => {
    const current = theme.global.current.value.colors;
    const groups = [];

    // Process each color
    Object.entries(current).forEach(([name, value]) => {
        // Skip if this is an 'on-' variant
        if (name.startsWith("on-")) return;

        // Create color group
        const group = {
            base: name,
            value,
            onValue: current[`on-${name}`],
        };

        groups.push(group);
    });

    return groups.sort((a, b) => a.base.localeCompare(b.base));
});

function changeTheme(themeName, event) {
    return switchTheme(theme, themeName, event);
}
</script>

<script>
export default {
    path: "/theme-color-demo",
    name: "Theme Color Demo",
    icon: "mdi-palette",
};
</script>
