<template>
    <div id="loading-animation" class="loading-container">
        <div class="loading-spinner"></div>
    </div> 
</template>

<style scoped> 
.loading-container {
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    display: flex;
    justify-content: center;
    align-items: center;
    background-color: rgba(0, 0, 0, 0); /* Make background transparent */
    animation: fadeIn 0.3s ease-in forwards;
}

.loading-spinner {
    width: 164px;
    height: 164px;
    border: 8px solid #0008;
    border-top: 8px solid #fff8;
    border-right: 8px solid #0008;
    border-bottom: 8px solid #fff8;
    border-radius: 50%;
    animation: spin 1s linear infinite;
}

@keyframes spin {
    0% {
        transform: rotate(0deg);
    }
    100% {
        transform: rotate(360deg);
    }
}

@keyframes fadeIn {
    0% {
        opacity: 0;
    }
    100% {
        opacity: 1;
    }
}
</style>
