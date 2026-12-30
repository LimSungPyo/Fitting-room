<script setup lang="ts">
import { RouterLink, RouterView } from "vue-router";
</script>

<template>
  <header class="top">
    <strong>업무 게시판</strong>
    <RouterLink class="board-button" to="/help">도움말</RouterLink>
  </header>
  <RouterView />
</template>

<style scoped>
.top {
  display: flex;
  gap: 16px;
  align-items: center;
  padding: 16px;
}
</style>
