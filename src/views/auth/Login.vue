<template>
  <div class="auth-container">
    <div class="card auth-card">
      <h1 class="title text-center mb-24">Welcome Back</h1>
      
      <form @submit.prevent="handleLogin" class="flex-col gap-16">
        <div class="flex-col gap-8">
          <label class="field-label" for="email">Email address</label>
          <input type="email" class="input-large w-100" id="email" v-model="email" required>
        </div>
        
        <div class="flex-col gap-8">
          <label class="field-label" for="password">Password</label>
          <PasswordInput id="password" v-model="password" required autocomplete="current-password" />
        </div>
        
        <div class="flex-row justify-end">
          <router-link class="auth-link-muted" to="/forgot-password">Forgot Password?</router-link>
        </div>
        
        <PrimaryButton class="w-100 mt-8" type="submit" :disabled="loading">
          <PendingLabel v-if="loading" text="Signing in" />
          <span v-else>Sign In</span>
        </PrimaryButton>

        <!--
          The free-tier API sleeps when idle, so the first login of the day can
          take 30-50s while the dyno cold-starts. Without this the button just
          says "Signing in..." and looks hung. Only shown once the request has
          been in flight past the threshold, so a normal fast login never sees it.
        -->
        <p v-if="showWakingHint" class="waking-hint" role="status">
          Waking up the server — this can take up to a minute on the first visit. Hang tight…
        </p>

        <div class="auth-switch">
          Don't have an account? 
          <router-link class="auth-link" to="/register">Sign Up</router-link>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup>
import { ref, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import PrimaryButton from '@/components/PrimaryButton.vue';
import PendingLabel from '@/components/PendingLabel.vue';
import PasswordInput from '@/components/PasswordInput.vue';

// A login still in flight after this long is almost certainly a cold-starting
// free-tier dyno, not a slow network — that's when the reassurance is worth showing.
const WAKING_HINT_DELAY_MS = 3000;

const email = ref('');
const password = ref('');
const loading = ref(false);
const showWakingHint = ref(false);
let wakingHintTimer = null;

const router = useRouter();
const authStore = useAuthStore();

const clearWakingHint = () => {
  if (wakingHintTimer) {
    clearTimeout(wakingHintTimer);
    wakingHintTimer = null;
  }
  showWakingHint.value = false;
};

const handleLogin = async () => {
  loading.value = true;
  wakingHintTimer = setTimeout(() => {
    showWakingHint.value = true;
  }, WAKING_HINT_DELAY_MS);
  try {
    await authStore.login({ email: email.value, password: password.value });
    router.push('/');
  } catch {
    // Invalid credentials / validation errors are surfaced as toasts by the
    // axios interceptor.
  } finally {
    loading.value = false;
    clearWakingHint();
  }
};

// Guard against the timer firing after the user navigates away mid-request.
onUnmounted(clearWakingHint);
</script>

<style scoped>
.auth-container {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: calc(100vh - 200px);
}

.auth-card {
  width: 100%;
  max-width: 400px;
  padding: 32px 24px;
}

.text-center {
  text-align: center;
}

.waking-hint {
  margin: 0;
  text-align: center;
  font-size: 13px;
  line-height: 1.4;
  color: var(--text-secondary);
}
</style>
