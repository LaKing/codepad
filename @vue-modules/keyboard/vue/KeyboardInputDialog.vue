<template>
    <div v-if="state.ctl" class="keyboard-overlay">
        <v-card class="keyboard-input-card" elevation="8">
            <v-card-text class="text-center pa-3">
                <div class="text-caption text-medium-emphasis mb-2">{{ state.cycleInfo || "¤¤&en Keyboard controll ¤¤&hu Billentyűzetes vezérlés ¤¤" }}</div>
                <div class="keyboard-input">
                    {{ state.str }}
                </div>
                <div v-if="state.txt" class="confirm-target pa-4">
                    <p style="text-transform: none">
                        <v-icon v-if="state.icon" class="pr-3">{{ state.icon }}</v-icon> {{ state.txt || "" }}
                    </p>
                </div>
            </v-card-text>
        </v-card>
    </div>
</template>

<script setup>
/* global window */
import { onMounted, onUnmounted } from "vue";

import { useKeyboardControll } from "@/keyboard/keyboardControll.mjs";
const { state, handleGlobalKeypress } = useKeyboardControll();

onMounted(() => {
    window.addEventListener("keydown", handleGlobalKeypress);
});

onUnmounted(() => {
    window.removeEventListener("keydown", handleGlobalKeypress);
});
</script>

<style scoped>
.keyboard-overlay {
    position: fixed;
    top: 20px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 9999;
    pointer-events: none;
}

.keyboard-input-card {
    min-width: 250px;
}

.keyboard-input {
    font-family: "Roboto Mono", monospace;
    font-size: 1.1rem;
    font-weight: 500;
    min-height: 1.5rem;
    padding: 6px 12px;
    background: rgba(var(--v-theme-primary), 0.1);
    border-radius: 4px;
    border: 1px solid rgba(var(--v-theme-primary), 0.3);
}
.confirm-target {
    font-family: "Roboto Mono", monospace;
    font-size: 1.1rem;
    font-weight: 500;
    min-height: 1.5rem;
    padding: 6px 12px;
    background: rgba(var(--v-theme-highlighted), 1);
    border-radius: 4px;
}

.cycle-info {
    margin-top: 8px;
    opacity: 0.8;
    font-size: 0.85rem;
}
</style>
