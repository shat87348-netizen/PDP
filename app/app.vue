<template>
  <UApp :locale="uiLocale">
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </UApp>
</template>
<script setup lang="ts">
import logo from '~/assets/img/guihua.png'

const { uiLocale, htmlLang } = useLocale()
useHead({ htmlAttrs: { lang: htmlLang }, link: [{ rel: 'icon', type: 'image/png', href: logo }] })
</script>
