<template>
    <v-app>
        <v-main>
            <router-view></router-view>
        </v-main>
        <ContextMenuComponent />
    </v-app>
</template>
<style scoped>
html {
    overflow: hidden !important;
}
</style>