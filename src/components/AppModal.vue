<script setup>
import { ref, watch } from 'vue'
import PrimaryButton from './PrimaryButton.vue'
import { useFocusTrap } from '../composables/useFocusTrap'
import { useModalLock } from '../composables/useModalLock'

const props = defineProps({
  show: Boolean,
  title: String,
  message: String,
  type: {
    type: String,
    default: 'confirm' // 'confirm', 'prompt', or 'custom'
  },
  defaultValue: {
    type: String,
    default: ''
  },
  confirmText: {
    type: String,
    default: 'OK'
  },
  cancelText: {
    type: String,
    default: 'Cancel'
  },
  maxWidth: {
    type: String,
    default: '400px'
  },
  maxHeight: {
    type: String,
    default: '90vh'
  },
  hideCancel: {
    type: Boolean,
    default: false
  },
  hideFooter: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['update:show', 'confirm', 'cancel'])

const inputValue = ref(props.defaultValue)
const inputRef = ref(null)
const modalRef = ref(null)
const titleId = 'modal-title-' + Math.random().toString(36).slice(2, 8)

// Escape closes; Tab is trapped inside the dialog. A prompt focuses its input,
// anything else focuses the dialog itself.
useFocusTrap(() => props.show, modalRef, {
  onEscape: () => onCancel(),
  initialFocus: () => (props.type === 'prompt' ? inputRef.value : null)
})

useModalLock(() => props.show)

watch(() => props.show, (newVal) => {
  if (newVal) inputValue.value = props.defaultValue
})

const onConfirm = () => {
  emit('confirm', props.type === 'prompt' ? inputValue.value : true)
  emit('update:show', false)
}

const onCancel = () => {
  emit('cancel')
  emit('update:show', false)
}
</script>

<template>
  <Transition name="modal-fade">
    <div v-if="show" class="modal-overlay" @click.self="onCancel">
      <div
        ref="modalRef"
        class="modal-content card modal-shell"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="title ? titleId : undefined"
        tabindex="-1"
        :style="{ maxWidth: maxWidth, maxHeight: maxHeight }"
      >

        <!-- Header -->
        <div class="modal-header">
          <slot name="header">
            <div class="modal-title-box">
              <h2 :id="titleId" class="subtitle m-0 text-accent modal-title">{{ title }}</h2>
              <p v-if="message" class="section-desc-top modal-message">{{ message }}</p>
            </div>
          </slot>
          <button class="close-modal-btn" @click="onCancel" title="Close" aria-label="Close dialog">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>

        <!-- Body -->
        <div v-if="$slots.default || type === 'prompt'" class="modal-body-container">
          <slot></slot>

          <div class="mt-12 mb-16" v-if="type === 'prompt'">
            <input 
              ref="inputRef"
              type="text" 
              class="input-large w-100" 
              v-model="inputValue" 
              @keyup.enter="onConfirm"
            />
          </div>
        </div>

        <!-- Footer -->
        <div v-if="!hideFooter && type !== 'custom'" class="modal-footer">
          <button v-if="!hideCancel" class="btn-secondary tap-target modal-action" @click="onCancel">{{ cancelText }}</button>
          <button 
            v-if="confirmText.toLowerCase().includes('delete') || confirmText.toLowerCase().includes('remove')"
            class="btn-danger tap-target modal-action"
            @click="onConfirm"
          >
            {{ confirmText }}
          </button>
          <PrimaryButton class="modal-action" 
            v-else
            @click="onConfirm"
          >
            {{ confirmText }}
          </PrimaryButton>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.modal-shell {
  display: flex;
  flex-direction: column;
}

.modal-header {
  width: 100%;
}

.modal-message {
  margin: 20px 0 0 0;
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.4;
}

.modal-body-container {
  flex-grow: 1;
  overflow-y: auto;
  padding-right: 4px;
  margin-top: 16px;
}

.modal-footer {
  display: flex;
  width: 100%;
  gap: 12px;
}

/* The footer buttons share the row equally. */
.modal-action {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: 0 16px;
}
</style>
