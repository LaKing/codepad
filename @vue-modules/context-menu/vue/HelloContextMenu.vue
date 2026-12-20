<template>
    <div class="pa-6">

        <!-- Dynamic menu example -->
        <div class="pt-10">
          	<p>Count: {{ data.count }}</p>
            <button @click="data.count++" style="margin-top: 10px">Increment Count</button>
        </div>

        <!-- Copy-specific example -->
        <div class="pt-10 pb-10">
            <h3>Copy Feature Demo</h3>
            <p>Select any text in this area and right-click to copy it.</p>
            <p><strong>Example text:</strong> This is some important text you might want to copy to clipboard.</p>
            <code style="padding: 4px">console.log("Copy this code snippet!")</code>
        </div>

        <h3>Directives</h3>

        <!-- Context Menu Directives example -->
        <div
            class="pt-10"
            v-cmd="[
                { label: 'CMD-Edit', onClick: () => console.log('Edit') },
                { label: 'CMD-Delete', onClick: () => console.log('remove') },
            ]"
        >
            <code style="padding: 4px">v-cmd: inline template</code>
        </div>
        <div class="pt-10" v-cmd="dynamicMenuItems">dynamicMenuItems: Right-click for dynamic menu</div>
        <div class="pt-10" v-cmd="getMenuItems()">getMenuItems() Context menu with methods</div>
    </div>
</template>

<script setup>
/* global alert document window */

import { reactive, onMounted, watch, onUnmounted, computed } from "vue";
import { useContextMenu } from "@/context-menu/useContextMenu.mjs";


const data = reactive({
    count: 0,
});

const dynamicMenuItems = computed(() => [
    { label: `Count: ${data.count}`, onClick: () => alert(data.count) },
    { label: "Reset", onClick: () => (data.count = 0) },
]);

function getMenuItems() {
    return [
        { label: "Action 1", onClick: () => console.log("handleAction1") },
        { label: "Action 2", onClick: () => console.log("handleAction2") },
    ];
}

</script>

<script>
export default {
    path: "/hello-context-menu",
    name: "hello-context-menu",
    root: "Home",
};
</script>
