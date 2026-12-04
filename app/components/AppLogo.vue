<script setup lang="ts">
import logo from '~/assets/img/guihua.png'
</script>

<template>
  <!-- Dark mode puts a white tile behind the navy mark so it stays visible. -->
  <img :src="logo" alt="" class="size-6 shrink-0 dark:bg-white dark:p-px">
</template>
