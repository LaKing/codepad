<template>
    <div class="pa-10">
        Welcome to the Vue3 LandingPage!
        <v-chip> OK </v-chip>
        <br />
        <a :href="loginLink()">{{ loginLink() }}</a>
        <br />
        <a :href="adminLink()">{{ adminLink() }}</a>
        <br />
    </div>
    <router-view></router-view>
</template>
<script setup>
// nothing to do here

import ß from "@/boilerplate/boilerplate.mjs";

function loginLink() {
    return `https://login.${ß.HOSTNAME}`;
}
function adminLink() {
    return `https://admin.${ß.HOSTNAME}`;
}
</script>

<style scoped>
html {
    overflow: hidden !important;
}
</style>
