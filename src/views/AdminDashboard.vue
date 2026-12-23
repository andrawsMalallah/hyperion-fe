<script setup>
import { MUSCLE_GROUPS } from '../utils/muscleColors'
import { EXERCISE_STATUS } from '../utils/exerciseStatus'
import { ref, computed, onMounted } from 'vue'
import { useAdminStore } from '../stores/admin'
import BackButton from '../components/BackButton.vue'
import PrimaryButton from '../components/PrimaryButton.vue'
import AppModal from '../components/AppModal.vue'
import PendingLabel from '../components/PendingLabel.vue'
import { MEASUREMENT_OPTIONS, measurementLabel } from '../utils/measurement'

const admin = useAdminStore()

// Must match the Contribute form + seeded catalog taxonomy.
// Per-row busy state so a click only disables the row being acted on.
const actingId = ref(null)

// Reject modal state
const showRejectModal = ref(false)
const rejectTarget = ref(null)
const rejectReason = ref('')

// A human label for the active contributor filter (set when the admin clicks a
// contributor name). The store only holds the id.
const contributorFilterName = ref('')

const hasActiveFilters = computed(() =>
  !!(admin.filters.status || admin.filters.target_muscle_group || admin.filters.search || admin.filters.created_by)
)

onMounted(() => {
  admin.fetchPending(1)
  admin.fetchExercises(1)
})

async function approve(exercise) {
  actingId.value = exercise.id
  try {
    await admin.approveExercise(exercise.id)
  } catch {
    // interceptor toasts
  } finally {
    actingId.value = null
  }
}

function openReject(exercise) {
  rejectTarget.value = exercise
  rejectReason.value = ''
  showRejectModal.value = true
}

async function confirmReject() {
  if (!rejectTarget.value) return
  const exercise = rejectTarget.value
  actingId.value = exercise.id
  showRejectModal.value = false
  try {
    await admin.rejectExercise(exercise.id, rejectReason.value.trim())
  } catch {
    // interceptor toasts
  } finally {
    actingId.value = null
    rejectTarget.value = null
  }
}

// --- Edit popup ---
const showEditModal = ref(false)
// A copy of the row's editable fields, so cancelling leaves the table untouched.
const editForm = ref(null)
const saving = ref(false)

function openEdit({ id, name, target_muscle_group, mechanics_type, measurement_type }) {
  editForm.value = { id, name, target_muscle_group, mechanics_type, measurement_type }
  showEditModal.value = true
}

async function saveEdit() {
  if (saving.value) return
  const { id, ...details } = editForm.value
  saving.value = true
  try {
    await admin.updateExercise(id, { ...details, name: details.name.trim() })
    showEditModal.value = false
  } catch {
    // Stays open with what was typed; the interceptor toasts the reason.
  } finally {
    saving.value = false
  }
}

// --- All-exercises filters ---
function applyFilters() {
  admin.fetchExercises(1)
}

function filterByContributor(contributor) {
  if (!contributor) return
  admin.filters.created_by = contributor.id
  contributorFilterName.value = contributor.name
  admin.fetchExercises(1)
}

function clearFilters() {
  admin.resetFilters()
  contributorFilterName.value = ''
  admin.fetchExercises(1)
}

function goToPendingPage(page) {
  if (page < 1 || page > admin.pendingLastPage) return
  admin.fetchPending(page)
}

function goToExercisesPage(page) {
  if (page < 1 || page > admin.exercisesLastPage) return
  admin.fetchExercises(page)
}

// Debounce the name-search input so we don't fire a request per keystroke.
let searchTimer = null
function onSearchInput() {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => admin.fetchExercises(1), 350)
}
</script>

<template>
  <div class="admin-page">
    <!-- Header -->
    <div class="flex-row mb-24 gap-12">
      <BackButton />
      <h1 class="title m-0">Admin</h1>
    </div>

    <!-- ===================== Pending requests ===================== -->
    <section class="admin-section mb-24">
      <div class="section-head">
        <h2 class="section-title">Pending requests</h2>
        <span class="count-badge">{{ admin.pendingTotal }}</span>
      </div>

      <!-- Loading skeleton (mirrors the pending table) -->
      <div v-if="admin.pendingLoading && admin.pending.length === 0" class="table-scroll card">
        <table class="admin-table">
          <thead>
            <tr>
              <th class="th-num">#</th>
              <th>Name</th>
              <th>Muscle Group</th>
              <th>Mechanics</th>
              <th>Measured</th>
              <th>Contributor</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="n in 4" :key="n">
              <td class="td-num"><span class="sk-bar sk-bar-num"></span></td>
              <td><span class="sk-bar sk-bar-w80"></span></td>
              <td><span class="sk-bar sk-bar-w60"></span></td>
              <td><span class="sk-bar sk-bar-w55"></span></td>
              <td><span class="sk-bar sk-bar-w50"></span></td>
              <td><span class="sk-bar"></span></td>
              <td>
                <div class="row-actions">
                  <span class="sk-bar sk-bar-btn"></span>
                  <span class="sk-bar sk-bar-btn"></span>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Empty state -->
      <div v-else-if="admin.pending.length === 0" class="card empty-state">
        <p class="empty-text">No pending contributions. You're all caught up.</p>
      </div>

      <!-- Pending table -->
      <div v-else class="table-scroll card">
        <table class="admin-table">
          <thead>
            <tr>
              <th class="th-num">#</th>
              <th>Name</th>
              <th>Muscle Group</th>
              <th>Mechanics</th>
              <th>Measured</th>
              <th>Contributor</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(exercise, index) in admin.pending" :key="exercise.id">
              <td class="td-num">{{ (admin.pendingPage - 1) * admin.pendingPerPage + index + 1 }}</td>
              <td class="td-name"><span class="name-inner">{{ exercise.name }}</span></td>
              <td>{{ exercise.target_muscle_group }}</td>
              <td>{{ exercise.mechanics_type }}</td>
              <td>{{ measurementLabel(exercise.measurement_type) }}</td>
              <td class="td-muted">{{ exercise.contributor ? exercise.contributor.name : '—' }}</td>
              <td>
                <div class="row-actions">
                  <button
                    class="btn-approve"
                    :disabled="actingId === exercise.id"
                    @click="approve(exercise)"
                  >
                    Approve
                  </button>
                  <button
                    class="btn-reject"
                    :disabled="actingId === exercise.id"
                    @click="openReject(exercise)"
                  >
                    Reject
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Pending pagination -->
      <div v-if="admin.pendingLastPage > 1" class="pagination">
        <button class="page-btn" :disabled="admin.pendingPage <= 1" @click="goToPendingPage(admin.pendingPage - 1)">Prev</button>
        <span class="page-info">Page {{ admin.pendingPage }} of {{ admin.pendingLastPage }}</span>
        <button class="page-btn" :disabled="admin.pendingPage >= admin.pendingLastPage" @click="goToPendingPage(admin.pendingPage + 1)">Next</button>
      </div>
    </section>

    <!-- ===================== All exercises ===================== -->
    <section class="admin-section">
      <div class="section-head">
        <h2 class="section-title">All exercises</h2>
        <span class="count-badge">{{ admin.exercisesTotal }}</span>
      </div>

      <!-- Filters -->
      <div class="card filters-card">
        <div class="filters-grid">
          <div class="filter-group">
            <label class="filter-label" for="filter-status">Status</label>
            <select id="filter-status" v-model="admin.filters.status" class="filter-input filter-select" @change="applyFilters">
              <option value="">All statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>

          <div class="filter-group">
            <label class="filter-label" for="filter-muscle">Muscle group</label>
            <select id="filter-muscle" v-model="admin.filters.target_muscle_group" class="filter-input filter-select" @change="applyFilters">
              <option value="">All groups</option>
              <option v-for="group in MUSCLE_GROUPS" :key="group" :value="group">{{ group }}</option>
            </select>
          </div>

          <div class="filter-group filter-search">
            <label class="filter-label" for="filter-search">Search name</label>
            <input
              id="filter-search"
              v-model="admin.filters.search"
              type="text"
              class="filter-input"
              placeholder="Exercise name..."
              @input="onSearchInput"
            />
          </div>
        </div>

        <!-- Active-filter chips -->
        <div v-if="hasActiveFilters" class="active-filters">
          <span v-if="contributorFilterName" class="filter-chip">
            Contributor: {{ contributorFilterName }}
          </span>
          <button class="clear-filters-btn" @click="clearFilters">Clear filters</button>
        </div>
      </div>

      <!-- Loading skeleton (mirrors the all-exercises table) -->
      <div v-if="admin.exercisesLoading && admin.exercises.length === 0" class="table-scroll card mt-16">
        <table class="admin-table">
          <thead>
            <tr>
              <th class="th-num">#</th>
              <th>Name</th>
              <th>Muscle Group</th>
              <th>Mechanics</th>
              <th>Measured</th>
              <th>Contributor</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="n in 6" :key="n">
              <td class="td-num"><span class="sk-bar sk-bar-num"></span></td>
              <td><span class="sk-bar sk-bar-w80"></span></td>
              <td><span class="sk-bar sk-bar-w60"></span></td>
              <td><span class="sk-bar sk-bar-w55"></span></td>
              <td><span class="sk-bar sk-bar-w50"></span></td>
              <td><span class="sk-bar"></span></td>
              <td><span class="sk-bar sk-bar-pill"></span></td>
              <td><span class="sk-bar sk-bar-icon"></span></td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Empty state -->
      <div v-else-if="admin.exercises.length === 0" class="card empty-state mt-16">
        <p class="empty-text">No exercises match these filters.</p>
      </div>

      <!-- Exercise table -->
      <div v-else class="table-scroll card mt-16">
        <table class="admin-table">
          <thead>
            <tr>
              <th class="th-num">#</th>
              <th>Name</th>
              <th>Muscle Group</th>
              <th>Mechanics</th>
              <th>Measured</th>
              <th>Contributor</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(exercise, index) in admin.exercises" :key="exercise.id">
              <td class="td-num">{{ (admin.exercisesPage - 1) * admin.exercisesPerPage + index + 1 }}</td>
              <td class="td-name">
                <span class="name-inner">
                  {{ exercise.name }}
                  <span v-if="exercise.status === 'rejected' && exercise.rejection_reason" class="reject-reason">
                    Reason: {{ exercise.rejection_reason }}
                  </span>
                </span>
              </td>
              <td>{{ exercise.target_muscle_group }}</td>
              <td>{{ exercise.mechanics_type }}</td>
              <td>{{ measurementLabel(exercise.measurement_type) }}</td>
              <td>
                <button
                  v-if="exercise.contributor"
                  class="tag-contributor-btn"
                  title="Filter by this contributor"
                  @click="filterByContributor(exercise.contributor)"
                >
                  {{ exercise.contributor.name }}
                </button>
                <span v-else class="td-muted">—</span>
              </td>
              <td>
                <span class="status-pill" :class="EXERCISE_STATUS[exercise.status]?.cls">
                  {{ EXERCISE_STATUS[exercise.status]?.label || exercise.status }}
                </span>
              </td>
              <td>
                <button
                  type="button"
                  class="icon-btn-header"
                  :aria-label="`Edit ${exercise.name}`"
                  title="Edit"
                  @click="openEdit(exercise)"
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 20h9"></path>
                    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                  </svg>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- All-exercises pagination -->
      <div v-if="admin.exercisesLastPage > 1" class="pagination">
        <button class="page-btn" :disabled="admin.exercisesPage <= 1" @click="goToExercisesPage(admin.exercisesPage - 1)">Prev</button>
        <span class="page-info">Page {{ admin.exercisesPage }} of {{ admin.exercisesLastPage }}</span>
        <button class="page-btn" :disabled="admin.exercisesPage >= admin.exercisesLastPage" @click="goToExercisesPage(admin.exercisesPage + 1)">Next</button>
      </div>
    </section>

    <!-- Reject reason modal -->
    <AppModal
      v-model:show="showRejectModal"
      title="Reject exercise"
      :message="rejectTarget ? `Reject &quot;${rejectTarget.name}&quot;? The contributor will be emailed. A reason is optional.` : ''"
      confirmText="Reject Exercise"
      cancelText="Cancel"
      @confirm="confirmReject"
    >
      <div class="reject-field">
        <label class="filter-label" for="reject-reason">Reason (optional)</label>
        <textarea
          id="reject-reason"
          v-model="rejectReason"
          class="filter-input reject-textarea"
          rows="3"
          maxlength="500"
          placeholder="e.g. Duplicate of an existing exercise"
        ></textarea>
      </div>
    </AppModal>

    <!-- Edit popup. `custom` type so it stays open when the save is refused. -->
    <AppModal v-model:show="showEditModal" title="Edit exercise" type="custom">
      <form v-if="editForm" class="edit-form" @submit.prevent="saveEdit">
        <div class="filter-group">
          <label class="filter-label" for="edit-name">Name</label>
          <input id="edit-name" v-model="editForm.name" type="text" class="filter-input" maxlength="255" required />
        </div>

        <div class="filter-group">
          <label class="filter-label" for="edit-muscle">Muscle group</label>
          <select id="edit-muscle" v-model="editForm.target_muscle_group" class="filter-input filter-select">
            <option v-for="group in MUSCLE_GROUPS" :key="group" :value="group">{{ group }}</option>
          </select>
        </div>

        <div class="filter-group">
          <label class="filter-label" for="edit-mechanics">Mechanics</label>
          <select id="edit-mechanics" v-model="editForm.mechanics_type" class="filter-input filter-select">
            <option value="Compound">Compound</option>
            <option value="Isolation">Isolation</option>
          </select>
        </div>

        <div class="filter-group">
          <label class="filter-label" for="edit-measured">Measured</label>
          <select id="edit-measured" v-model="editForm.measurement_type" class="filter-input filter-select">
            <option v-for="option in MEASUREMENT_OPTIONS" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </div>

        <div class="edit-actions">
          <button type="button" class="btn-secondary tap-target" @click="showEditModal = false">Cancel</button>
          <PrimaryButton type="submit" :disabled="saving">
            <PendingLabel v-if="saving" text="Saving" />
            <template v-else>Save</template>
          </PrimaryButton>
        </div>
      </form>
    </AppModal>
  </div>
</template>

<style scoped>
.admin-section {
  margin-bottom: 24px;
}

.section-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 16px;
}

.section-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
}

.count-badge {
  background-color: rgba(204, 255, 0, 0.1);
  color: var(--primary-accent);
  font-size: 12px;
  font-weight: 700;
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid rgba(204, 255, 0, 0.2);
}

/* Table */
.table-scroll {
  padding: 0;
  overflow-x: auto;
  border: 1px solid var(--border-color);
  background: var(--bg-surface);
  margin-bottom: 0;
}

.admin-table {
  width: 100%;
  /* Auto layout keeps the other columns naturally sized; the Name column is
     constrained on its own via .name-inner so it wraps the same in every table.
     min-width forces horizontal scroll (via .table-scroll) on narrow screens. */
  min-width: 640px;
  border-collapse: collapse;
  font-size: 13px;
}

.admin-table th {
  text-align: left;
  /* Side padding matches the body cells so headers line up over their columns. */
  padding: 12px 12px;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--text-secondary);
  border-bottom: 1px solid var(--border-color);
  white-space: nowrap;
}

.th-num,
.td-num {
  width: 44px;
  text-align: right;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  /* Never break the row number across lines (e.g. "10"). */
  white-space: nowrap;
}

.admin-table td {
  padding: 12px 12px;
  color: var(--text-secondary);
  border-bottom: 1px solid var(--border-color);
  vertical-align: middle;
  /* Long values wrap between words so the table fits big screens without
     horizontal scroll; narrow screens still scroll via the table's min-width.
     break-word (not anywhere) so columns keep their natural width instead of
     collapsing to a single character. */
  overflow-wrap: break-word;
}

.admin-table tbody tr:last-child td {
  border-bottom: none;
}

.admin-table tbody tr:hover {
  background-color: rgba(255, 255, 255, 0.02);
}

.td-name {
  color: var(--text-primary);
  font-weight: 700;
}

/* Fixed-width inner box so the name wraps at exactly the same width in every
   table, independent of how wide auto-layout makes the column. */
.name-inner {
  display: inline-block;
  width: 170px;
}

.td-muted {
  color: var(--text-secondary);
}

.reject-reason {
  display: block;
  margin-top: 3px;
  font-size: 12px;
  color: var(--text-secondary);
  font-style: italic;
  font-weight: 400;
}

.tag-contributor-btn {
  background: none;
  border: none;
  padding: 0;
  color: var(--primary-accent);
  font-size: 13px;
  font-family: inherit;
  /* Buttons centre their text by default, which shows once a long name wraps. */
  text-align: left;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}

/* Actions — kept on one line, left-aligned under the "Actions" header. */
.row-actions {
  display: flex;
  gap: 8px;
}

.btn-approve,
.btn-reject {
  padding: 5px 12px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 700;
  font-family: inherit;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.2s ease;
  border: 1px solid transparent;
}

.btn-approve {
  background-color: rgba(204, 255, 0, 0.1);
  border-color: rgba(204, 255, 0, 0.3);
  color: var(--primary-accent);
}

.btn-approve:hover:not(:disabled) {
  background-color: rgba(204, 255, 0, 0.18);
}

.btn-reject {
  background-color: rgba(255, 80, 80, 0.08);
  border-color: rgba(255, 80, 80, 0.3);
  color: #ff6b6b;
}

.btn-reject:hover:not(:disabled) {
  background-color: rgba(255, 80, 80, 0.16);
}

.btn-approve:disabled,
.btn-reject:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Status pill */
/* Filters */
.filters-card {
  padding: 18px;
  border: 1px solid var(--border-color);
  background: var(--bg-surface);
  margin-bottom: 0;
}

.filters-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.filter-search {
  grid-column: 1 / -1;
}

.filter-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.filter-label {
  font-size: 11px;
  font-weight: 700;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.filter-input {
  width: 100%;
  padding: 10px 14px;
  background-color: rgba(0, 0, 0, 0.25);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  color: var(--text-primary);
  font-size: 14px;
  font-family: inherit;
  outline: none;
  transition: border-color 0.2s ease;
}

.filter-input:focus {
  border-color: var(--primary-accent);
}

.filter-select {
  appearance: none;
  cursor: pointer;
  background-image: url("data:image/svg+xml,%3Csvg width='12' height='8' viewBox='0 0 12 8' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1.5L6 6.5L11 1.5' stroke='%23AAAAAA' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 14px center;
  padding-right: 40px;
}

.filter-select option {
  background-color: #1a1a1a;
  color: var(--text-primary);
}

.active-filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 14px;
}

.filter-chip {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  background-color: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--border-color);
  padding: 4px 10px;
  border-radius: 999px;
}

.clear-filters-btn {
  background: none;
  border: none;
  color: var(--primary-accent);
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}

/* Pagination */
.pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  margin-top: 16px;
}

.page-btn {
  padding: 8px 16px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background-color: rgba(0, 0, 0, 0.15);
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: all 0.2s ease;
}

.page-btn:hover:not(:disabled) {
  border-color: var(--text-secondary);
}

.page-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.page-info {
  font-size: 13px;
  color: var(--text-secondary);
}

/* Empty + skeleton */
.empty-state {
  padding: 28px 20px;
  text-align: center;
  border: 1px dashed var(--border-color);
  background: var(--bg-surface);
  margin-bottom: 0;
}

.empty-text {
  font-size: 13px;
  color: var(--text-secondary);
  margin: 0;
}

/* Reject modal field */
.reject-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.reject-textarea {
  resize: vertical;
  min-height: 72px;
  line-height: 1.5;
}

/* Edit popup */
.edit-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.edit-actions {
  display: flex;
  gap: 12px;
  margin-top: 10px;
}

.edit-actions > * {
  flex: 1;
}
</style>
