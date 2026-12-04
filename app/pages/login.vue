<script setup lang="ts">
import { BackendError } from '~/utils/backend/mapping'
import background from '~/assets/img/img1.png'

definePageMeta({ layout: false, title: 'Sign in' })
const { t, uiLocale, htmlLang } = useLocale()
useHead({ title: () => t('Sign in'), htmlAttrs: { lang: htmlLang } })

const route = useRoute()
const { enabled } = useBackend()
const session = useSession()

const form = reactive({ userName: '', password: '' })
const error = ref<string | null>(null)
const busy = ref(false)

// A direct visit to /login when the backend is not in use, or when already signed in, goes straight to the app.
onMounted(async () => {
  if (!enabled) return navigateTo('/')
  if (!session.checked.value) await session.refresh()
  if (session.user.value) await navigateTo(target())
})

/** Only paths inside this app are accepted as the page to return to. */
const target = () => {
  const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/'
  return redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : '/'
}

async function submit() {
  error.value = null
  busy.value = true
  try {
    await session.login(form.userName, form.password)
    form.password = ''
    await navigateTo(target())
  } catch (e) {
    error.value = e instanceof BackendError ? t(e.message) : t('Sign-in failed. Try again.')
    form.password = ''
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UApp :locale="uiLocale">
    <!-- The picture fills the page; the sign-in panel sits over the open sky on the right, see-through, with square corners. -->
    <main
      class="flex min-h-screen items-center justify-center bg-cover bg-center bg-no-repeat p-4 sm:justify-end sm:pr-[8vw]"
      :style="{ backgroundImage: `url(${background})`, backgroundColor: '#020617' }"
      data-testid="login-page"
    >
      <UCard
        class="w-full max-w-sm rounded-none bg-default/60 shadow-2xl ring-white/15 backdrop-blur-md"
        :ui="{ root: 'rounded-none', header: 'border-white/10', body: 'space-y-4' }"
        data-testid="login-panel"
      >
        <template #header>
          <div class="flex items-center gap-2">
            <AppLogo />
            <h1 class="font-semibold">{{ t('Task Planning') }}</h1>
            <SettingsButton class="ml-auto" />
          </div>
        </template>
        <form class="space-y-4" @submit.prevent="submit">
          <UFormField :label="t('Account')" required>
            <UInput v-model="form.userName" autocomplete="username" autofocus class="w-full" :disabled="busy" />
          </UFormField>
          <UFormField :label="t('Password')" required>
            <UInput v-model="form.password" type="password" autocomplete="current-password" class="w-full" :disabled="busy" />
          </UFormField>
          <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-circle-alert" :title="error" />
          <UButton type="submit" block :label="t('Sign in')" :loading="busy" />
        </form>
      </UCard>
    </main>
  </UApp>
</template>
