<script setup lang="ts">
defineProps<{ title: string }>();
</script>

<template>
  <!-- 제목과 내용을 묶는 상자 -->
  <section class="card">
    <h2>{{ title }}</h2>
    <slot />
    <footer v-if="$slots.actions" class="actions">
      <slot name="actions" />
    </footer>
  </section>
</template>

<style scoped>
.card {
  margin: 16px;
  padding: 16px;
  border: 1px solid var(--board-line);
}

.actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}
</style>
