<script setup lang="ts">
type Variant = "primary" | "outline" | "danger";

withDefaults(defineProps<{ variant?: Variant; disabled?: boolean }>(), { variant: "primary" });
</script>

<template>
  <button type="button" class="base-button" :class="`base-button--${variant}`" :disabled="disabled">
    <slot />
  </button>
</template>

<style scoped>
.base-button {
  padding: 8px 16px;
  border: 1px solid transparent;
  border-radius: var(--board-radius);
  cursor: pointer;
}

.base-button--primary {
  background: var(--board-primary);
  color: #fff;
}

.base-button--primary:hover {
  background: #1a47b0;
}

.base-button--outline {
  border-color: var(--board-line);
  background: #fff;
}

.base-button--danger {
  background: var(--board-danger);
  color: #fff;
}
</style>
