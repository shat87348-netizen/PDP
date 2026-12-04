<script setup lang="ts">
const colors = ['primary', 'secondary', 'tertiary', 'info', 'success', 'warning', 'error', 'neutral'] as const
</script>

<template>
  <div class="grid gap-4 sm:grid-cols-2">
    <UCard v-for="color in colors" :key="color">
      <template #header>
        <span class="font-semibold capitalize">{{ color }}</span>
      </template>
      <div class="flex flex-wrap items-center gap-2">
        <UButton :color="color" label="Solid" />
        <UButton :color="color" variant="outline" label="Outline" />
        <UButton :color="color" variant="soft" label="Soft" />
        <UBadge :color="color" label="Badge" />
        <UProgress :color="color" :model-value="60" class="w-full" />
      </div>
    </UCard>
  </div>
</template>
