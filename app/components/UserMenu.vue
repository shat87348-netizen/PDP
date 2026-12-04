<script setup lang="ts">
const { t } = useLocale()
const { enabled } = useBackend()
const { user, logout } = useSession()
const devAuth = !!useRuntimeConfig().public.backendDevAuth
const { directUrl } = useBackend()

async function signOut() {
  await logout()
  await navigateTo('/login')
}
</script>

<template>
  <div v-if="enabled && user" class="flex items-center gap-2" data-testid="user-menu">
    <span class="hidden text-sm text-muted xl:inline" :title="user.roleCode ? t('Role: {role}', { role: user.roleCode }) : undefined">{{ user.nickName || user.userName }}</span>
    <UBadge v-if="devAuth" color="warning" variant="subtle" size="sm" icon="i-lucide-flask-conical" :label="directUrl ? t('Development token · direct') : t('Development token')" :title="directUrl ? t('Signed in with the development token. The browser calls {url} directly.', { url: directUrl }) : t('Signed in with the development token. There is no sign-in.')" />
    <UButton v-else color="neutral" variant="ghost" size="sm" icon="i-lucide-log-out" :aria-label="t('Sign out')" :title="t('Sign out')" @click="signOut"><span class="hidden xl:inline">{{ t('Sign out') }}</span></UButton>
  </div>
</template>
