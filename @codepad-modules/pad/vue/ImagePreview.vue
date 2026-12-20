<template>
    <div class="preview-scroll">
        <div class="image-preview">
            <img :src="src" :alt="pad" />
        </div>
    </div>
</template>

<script setup>
import { computed } from "vue";

const props = defineProps({
    pad: String,
});

const src = computed(() => "/preview?file=" + encodeURIComponent(props.pad));
</script>

<style scoped>
.preview-scroll {
    height: 100%;
    overflow: auto;
}
.image-preview {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 100%;
    padding: 16px;
}
.image-preview img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
}
</style>
