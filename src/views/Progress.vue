<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue'
import { useProgressStore } from '../stores/progress'
import { useBodyweightStore } from '../stores/bodyweight'
import { useWorkoutStore } from '../stores/workout'
import { useToastStore } from '../stores/toast'
import PrimaryButton from '../components/PrimaryButton.vue'
import BackButton from '../components/BackButton.vue'
import AppModal from '../components/AppModal.vue'
import { formatWeight, toKg } from '../utils/units'
import TrendChart from '../components/TrendChart.vue'
import VolumeChart from '../components/VolumeChart.vue'
import PendingLabel from '../components/PendingLabel.vue'
import BodyWeightChart from '../components/BodyWeightChart.vue'
import { dateFmt } from '../utils/chart'
import { formatDuration } from '../utils/measurement'

const progressStore = useProgressStore()
const bodyweightStore = useBodyweightStore()
const workoutStore = useWorkoutStore()
const toastStore = useToastStore()

const pageLoading = ref(true)
const unit = computed(() => workoutStore.weightUnit)

onMounted(async () => {
  // All trends/volume/PRs come from one server-side aggregate call now. Force a
  // fresh fetch each visit so the page reflects the latest session immediately
  // (a workout finished/edited/deleted just before opening Progress). Body
  // weight is independent of workout data, so it loads in parallel and its card
  // shows even before the first workout is logged.
  await Promise.all([progressStore.fetchStats(true), bodyweightStore.fetch(true)])
  if (!selectedExerciseId.value && exerciseOptions.value.length > 0) {
    selectedExerciseId.value = exerciseOptions.value[0].id
  }
  pageLoading.value = false
  // Wait for the charts to actually mount before measuring their container.
  await nextTick()
  measure()
  window.addEventListener('resize', measure)
})

onUnmounted(() => window.removeEventListener('resize', measure))

// Any logged exercises means there's data to show.
const hasData = computed(() => progressStore.exercises.length > 0)

// Exercises present in history, most-logged first (from the endpoint).
const exerciseOptions = computed(() => progressStore.exercises)

const selectedExerciseId = ref(null)

// True while the selected exercise's series is being lazy-fetched.
const seriesLoading = computed(() => progressStore.seriesLoading)

// The page ships only the first exercise's series; fetch the rest on demand when
// the dropdown changes (cached after the first load, so no repeat call).
watch(selectedExerciseId, (id) => {
  if (id != null) progressStore.fetchExerciseSeries(id)
})

// ---- Stat tiles (server-computed)
const weekStats = computed(() => progressStore.week)

// ---- PR feed: server-computed; parse dates for formatting.
const recentPRs = computed(() =>
  progressStore.recentPrs.map(pr => ({ ...pr, date: new Date(pr.date) }))
)

// A PR reads differently per measurement type: an estimated 1RM for weighted
// exercises, a rep count for bodyweight, a hold for timed. `kind` comes from
// the server so the two can't disagree about which math produced the record.
function prDetail(pr) {
  const added = Number(pr.weight) > 0 ? ` +${formatWeight(pr.weight, unit.value)}${unit.value}` : ''

  if (pr.kind === 'duration') return `${formatDuration(pr.duration_seconds)} hold${added}`
  if (pr.kind === 'reps') return `${pr.reps} reps${added}`

  return `${formatWeight(pr.weight, unit.value)}${unit.value} × ${pr.reps} · est. ${formatWeight(pr.e1rm, unit.value)}${unit.value}`
}

// ---- Chart geometry
// viewWidth is the visible plotting area (the card's inner width). Each chart
// computes its own content width from the number of data points, so when there
// are many sessions the SVG grows past the viewport and scrolls horizontally —
// keeping every label legible instead of cramming them together.
const chartWrap = ref(null)
const bwWrap = ref(null)
const viewWidth = ref(560)
function measure() {
  // The est-1RM card only exists when there's workout data; fall back to the
  // always-present Body Weight card so the width is still measured (not left at
  // the 560 default) on an account with no workouts yet.
  const el = chartWrap.value || bwWrap.value
  if (el) viewWidth.value = Math.max(240, el.clientWidth - 40)
}

const trendPoints = computed(() => {
  const series = progressStore.e1rmByExercise[selectedExerciseId.value] || []
  return series.map(p => ({ ...p, date: new Date(p.date) }))
})

const volumeWeeks = computed(() =>
  progressStore.weeklyVolume.map(w => ({ weekStart: new Date(w.week_start), volume: w.volume }))
)

// ---- Recent PRs smooth scroll (from the PRs stat tile)
const recentPRsSection = ref(null)
function scrollToPRs() {
  recentPRsSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}


// Best working set from the 5 most recent sessions of the selected exercise,
// newest first (trendPoints is oldest-first).
const recentTopSets = computed(() => [...trendPoints.value].reverse().slice(0, 5))

// ---- Body weight
// A YYYY-MM-DD string in the *local* day, not UTC — using toISOString directly
// can roll the date back a step for users in negative offsets near midnight.
function localYmd(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

// Parse a 'YYYY-MM-DD' as a local calendar day (new Date('2026-07-18') is UTC
// midnight, which can display as the previous day in a negative-offset zone).
function parseYmd(ymd) {
  const [year, month, day] = ymd.split('-').map(Number)
  return new Date(year, month - 1, day)
}

const today = localYmd()
const weightInput = ref('')
const dateInput = ref(today)

// Oldest-first points for the chart; parse dates as local days.
const bodyPoints = computed(() =>
  bodyweightStore.entries.map(entry => ({ date: parseYmd(entry.measured_on), weight: entry.weight }))
)

// Newest-first, capped — the compact list under the chart.
const recentBodyEntries = computed(() => [...bodyweightStore.entries].reverse().slice(0, 6))

const canLogWeight = computed(() => Number(weightInput.value) > 0 && !!dateInput.value)

function bodyDateLabel(ymd) {
  return parseYmd(ymd).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

async function submitWeight() {
  if (!canLogWeight.value || bodyweightStore.saving) return
  // Inputs are in the display unit; store canonically in kg (rounded to the
  // column's 2 decimals) exactly like set weights.
  const kg = Number(toKg(weightInput.value, unit.value).toFixed(2))
  if (!(kg > 0)) return
  const ok = await bodyweightStore.logWeight(kg, dateInput.value)
  if (ok) {
    toastStore.success('Weight logged.')
    weightInput.value = '' // keep the date so consecutive days are quick to add
  }
}

// Deletion is confirmed first: it's destructive, unrecoverable, and the row now
// leaves the list the instant it's pressed — so a mis-tap would otherwise remove
// a day's weight with no chance to catch it.
const showDeleteModal = ref(false)
const pendingDeleteEntry = ref(null)

function askDeleteBodyEntry(entry) {
  pendingDeleteEntry.value = entry
  showDeleteModal.value = true
}

// Message is built here rather than inline so the template stays readable; it
// names the date AND the weight, since the date alone is easy to misread in a
// list of similar rows.
const deleteEntryMessage = computed(() => {
  const entry = pendingDeleteEntry.value
  if (!entry) return ''
  return `Delete the entry for ${bodyDateLabel(entry.measured_on)} (${formatWeight(entry.weight, unit.value)}${unit.value})? This can't be undone.`
})

async function deleteBodyEntry() {
  const entry = pendingDeleteEntry.value
  pendingDeleteEntry.value = null
  if (!entry) return

  const ok = await bodyweightStore.remove(entry.id)
  if (ok) toastStore.success('Entry deleted.')
}
</script>

<template>
  <div class="progress-page">
    <div class="flex-row mb-24 gap-12">
      <BackButton />
      <h1 class="title m-0">Progress</h1>
    </div>

    <!-- Loading — mirrors the tiles, filter and chart cards below -->
    <div v-if="pageLoading" class="progress-skeleton" aria-hidden="true">
      <!-- Stat tiles: label bar over value bar, in real tile chrome -->
      <div class="stat-tiles mb-24">
        <div v-for="n in 3" :key="n" class="card stat-tile">
          <div class="sk sk-shimmer sk-tile-label"></div>
          <div class="sk sk-shimmer sk-tile-value"></div>
        </div>
      </div>

      <!-- Filter row: label + select -->
      <div class="filter-row mb-16">
        <div class="sk sk-shimmer sk-filter-label"></div>
        <div class="sk sk-shimmer sk-filter-select"></div>
      </div>

      <!-- Chart cards: title/subtitle + a chart-shaped placeholder -->
      <div v-for="n in 2" :key="'c' + n" class="card chart-card mb-24">
        <div class="sk sk-shimmer sk-chart-title"></div>
        <div class="sk sk-shimmer sk-chart-subtitle"></div>
        <div class="skel-chart" :style="{ height: n === 1 ? '188px' : '148px' }">
          <!-- faint y-axis ticks + a run of bars, hinting at the real chart -->
          <div class="skel-chart-grid">
            <span v-for="g in 4" :key="g"></span>
          </div>
          <div class="skel-chart-bars">
            <span
              v-for="(b, i) in (n === 1 ? 7 : 8)"
              :key="i"
              class="sk sk-shimmer"
              :style="{ height: [45, 62, 38, 70, 55, 80, 60, 48][i] + '%' }"
            ></span>
          </div>
        </div>
      </div>
    </div>

    <template v-else>
    <!-- Workout-derived progress; its own empty state when nothing is logged.
         The Body Weight card below sits outside this branch so it's usable
         before the first workout. -->
    <div v-if="!hasData" class="empty-state card py-40 text-center">
      <p class="empty-message">Log a few workouts and your progress charts will appear here.</p>
      <PrimaryButton to="/" class="inline-flex no-underline px-24 button-centered">
        Start Training
      </PrimaryButton>
    </div>

    <template v-else>
      <!-- Stat tiles -->
      <div class="stat-tiles mb-24">
        <div class="card stat-tile">
          <span class="tile-label">Sessions this week</span>
          <span class="tile-value">{{ weekStats.sessions }}</span>
        </div>
        <div class="card stat-tile">
          <span class="tile-label">Volume this week</span>
          <span class="tile-value">{{ formatWeight(weekStats.volume, unit) }}<span class="tile-unit">{{ unit }}</span></span>
        </div>
        <button
          type="button"
          class="card stat-tile stat-tile--action"
          :disabled="recentPRs.length === 0"
          @click="scrollToPRs"
          title="Jump to Recent PRs"
        >
          <span class="tile-label">PRs (recent)</span>
          <span class="tile-value">{{ recentPRs.length }}</span>
        </button>
      </div>

      <!-- Filter row -->
      <div class="filter-row mb-16">
        <label class="filter-label" for="exercise-select">Exercise</label>
        <select id="exercise-select" class="exercise-select" v-model="selectedExerciseId">
          <option v-for="opt in exerciseOptions" :key="opt.id" :value="opt.id">{{ opt.name }}</option>
        </select>
      </div>

      <!-- Est. 1RM trend -->
      <div class="card chart-card mb-24" ref="chartWrap">
        <h2 class="chart-title">Estimated 1RM ({{ unit }})</h2>
        <p class="chart-sub">Best working set per session · Epley: weight × (1 + reps ÷ 30)</p>

        <!-- Skeleton while the selected exercise's series lazy-loads -->
        <div v-if="seriesLoading" class="skel-chart skel-chart--tall" aria-hidden="true">
          <div class="skel-chart-grid"><span v-for="g in 4" :key="g"></span></div>
          <div class="skel-chart-bars">
            <span v-for="(b, i) in 7" :key="i" class="sk sk-shimmer" :style="{ height: [45, 62, 38, 70, 55, 80, 60][i] + '%' }"></span>
          </div>
        </div>
        <TrendChart v-else :points="trendPoints" :unit="unit" :view-width="viewWidth" />
      </div>

      <!-- Recent top sets: best working set from the last 5 sessions of the
           selected exercise (always visible, newest first) -->
      <div class="card chart-card mb-24" v-if="seriesLoading || recentTopSets.length > 0">
        <h2 class="chart-title">Recent Top Sets</h2>
        <p class="chart-sub">Best working set from your last 5 sessions</p>
        <!-- Skeleton rows while the selected exercise's series lazy-loads -->
        <div v-if="seriesLoading" class="topsets-skeleton" aria-hidden="true">
          <div v-for="n in 5" :key="n" class="sk sk-shimmer topsets-skel-row"></div>
        </div>
        <table v-else class="data-table">
          <caption class="visually-hidden">Best set per session for the selected exercise, most recent first</caption>
          <thead>
            <tr><th>Date</th><th>Best set</th><th>Est. 1RM ({{ unit }})</th></tr>
          </thead>
          <tbody>
            <tr v-for="p in recentTopSets" :key="p.date.getTime()">
              <td>{{ p.date.toLocaleDateString() }}</td>
              <td>{{ formatWeight(p.weight, unit) }}{{ unit }} × {{ p.reps }}</td>
              <td>{{ formatWeight(p.e1rm, unit) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Weekly volume -->
      <div class="card chart-card mb-24">
        <h2 class="chart-title">Weekly volume ({{ unit }})</h2>
        <p class="chart-sub">Working sets only, weight × reps</p>

        <VolumeChart :weeks="volumeWeeks" :unit="unit" :view-width="viewWidth" />
      </div>

      <!-- Recent PRs -->
      <div class="card chart-card mb-24" v-if="recentPRs.length > 0" ref="recentPRsSection">
        <h2 class="chart-title">Recent PRs</h2>
        <div class="pr-list">
          <div v-for="(pr, i) in recentPRs" :key="i" class="pr-row">
            <span class="pr-badge" aria-hidden="true">PR</span>
            <div class="pr-info">
              <span class="pr-exercise">{{ pr.exercise }}</span>
              <span class="pr-detail">{{ prDetail(pr) }}</span>
            </div>
            <span class="pr-date">{{ dateFmt(pr.date) }}</span>
          </div>
        </div>
      </div>
      </template>

      <!-- Body Weight — always available, independent of workout data -->
      <div class="card chart-card mb-24 bodyweight-card" ref="bwWrap">
        <div class="bw-header">
          <h2 class="chart-title">Body Weight</h2>
          <div v-if="bodyweightStore.latest" class="bw-current">
            <span class="bw-current-value">{{ formatWeight(bodyweightStore.latest.weight, unit) }}<span class="tile-unit">{{ unit }}</span></span>
            <span class="bw-current-date">{{ bodyDateLabel(bodyweightStore.latest.measured_on) }}</span>
          </div>
        </div>

        <!-- Full-width under the header row rather than inside it: sharing that
             flex row with the current-weight figure squeezed the note into a
             narrow column on a phone. This is the card's ONE note at every state
             — the chart no longer emits a competing text-only empty state, it
             keeps its frame and labels itself inside the plot. -->
        <p class="chart-sub bw-sub">One entry per day · logging a day again updates it</p>

        <BodyWeightChart :points="bodyPoints" :unit="unit" :view-width="viewWidth" />

        <form class="bw-form" @submit.prevent="submitWeight">
          <div class="bw-field">
            <label class="bw-label" for="bw-weight">Weight ({{ unit }})</label>
            <input
              id="bw-weight"
              v-model="weightInput"
              type="number"
              inputmode="decimal"
              step="0.1"
              min="0"
              class="bw-input"
              placeholder="0.0"
            />
          </div>
          <div class="bw-field">
            <label class="bw-label" for="bw-date">Date</label>
            <input id="bw-date" v-model="dateInput" type="date" :max="today" class="bw-input" />
          </div>
          <PrimaryButton type="submit" class="bw-submit" :disabled="!canLogWeight || bodyweightStore.saving">
            <PendingLabel v-if="bodyweightStore.saving" text="Saving" />
            <template v-else>Log</template>
          </PrimaryButton>
        </form>

        <ul v-if="recentBodyEntries.length" class="bw-list">
          <li v-for="entry in recentBodyEntries" :key="entry.id" class="bw-list-row">
            <span class="bw-list-date">{{ bodyDateLabel(entry.measured_on) }}</span>
            <span class="bw-list-weight">{{ formatWeight(entry.weight, unit) }}{{ unit }}</span>
            <button
              type="button"
              class="bw-delete"
              :aria-label="`Delete entry for ${bodyDateLabel(entry.measured_on)}`"
              @click="askDeleteBodyEntry(entry)"
            >×</button>
          </li>
        </ul>
      </div>

      <AppModal
        v-model:show="showDeleteModal"
        title="Delete Entry"
        :message="deleteEntryMessage"
        confirm-text="Delete Entry"
        cancel-text="Keep"
        @confirm="deleteBodyEntry"
        @cancel="pendingDeleteEntry = null"
      />
    </template>
  </div>
</template>

<style scoped>
.stat-tiles {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
}

/* --- Loading skeleton --- */
/* Skeleton primitives with a moving sheen (matches Home/History), shaped like
   the real content below so the transition into loaded state doesn't jump. */
.sk {
  background: var(--bg-surface-hover);
  border-radius: 6px;
  flex-shrink: 0;
}

.sk-shimmer {
  position: relative;
  overflow: hidden;
}

.sk-shimmer::after {
  content: '';
  position: absolute;
  inset: 0;
  transform: translateX(-100%);
  background: linear-gradient(
    90deg,
    transparent 0%,
    rgba(255, 255, 255, 0.06) 50%,
    transparent 100%
  );
  animation: sk-sheen 1.4s infinite;
}

@keyframes sk-sheen {
  100% { transform: translateX(100%); }
}

/* Chart placeholder: a bordered plot area with faint gridlines and a row of
   varied-height bars, so it reads as a chart rather than a blank block. */
.skel-chart {
  position: relative;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: rgba(0, 0, 0, 0.12);
  padding: 12px 12px 12px 40px;
}

.skel-chart-grid {
  position: absolute;
  inset: 12px 12px 12px 40px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.skel-chart-grid span {
  height: 1px;
  background: rgba(255, 255, 255, 0.05);
}

.skel-chart-bars {
  position: relative;
  height: 100%;
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.skel-chart-bars .sk {
  flex: 1;
  border-radius: 4px 4px 0 0;
  min-width: 0;
}

@media (prefers-reduced-motion: reduce) {
  .sk-shimmer::after {
    animation: none;
  }
}

@media (max-width: 480px) {
  .stat-tiles {
    grid-template-columns: 1fr 1fr;
    /* Equal horizontal and vertical spacing between the 2-then-1 tiles. */
    column-gap: 8px;
    row-gap: 8px;
  }
}

.stat-tile {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px;
  border: 1px solid var(--border-color);
  /* Base .card adds margin-bottom:16px; inside the grid that stacks onto the
     row-gap and makes the vertical gap larger than the horizontal one. */
  margin-bottom: 0;
}

/* PRs tile doubles as a jump-to-Recent-PRs button */
.stat-tile--action {
  cursor: pointer;
  text-align: left;
  font: inherit;
  transition: border-color 0.18s ease, transform 0.18s ease;
}

.stat-tile--action:not(:disabled):hover {
  border-color: var(--primary-accent);
  transform: translateY(-1px);
}

.stat-tile--action:disabled {
  cursor: default;
}

.tile-label {
  font-size: 10px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--text-secondary);
}

.tile-value {
  font-size: 26px;
  font-weight: 800;
  color: var(--text-primary);
  line-height: 1;
}

.tile-unit {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-left: 4px;
}

.filter-row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.filter-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.exercise-select {
  width: 100%;
  max-width: 400px;
  /* Drop the native dropdown arrow (which the browser insets with a large gap,
     making it look shifted left) for a custom chevron pinned a controlled 12px
     from the right edge — symmetric with the text's 12px on the left. */
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
  background-color: var(--bg-surface);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='%23AAAAAA' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 12px center;
  background-size: 16px;
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  /* Extra right padding reserves room for the chevron so long names don't run under it. */
  padding: 10px 36px 10px 12px;
  font-size: 14px;
  font-weight: 600;
}

.exercise-select:focus {
  outline: none;
  border-color: var(--primary-accent);
}

.chart-card {
  padding: 20px;
  border: 1px solid var(--border-color);
  overflow: hidden;
}

.chart-title {
  font-size: 15px;
  font-weight: 800;
  margin: 0;
  color: var(--text-primary);
}

.chart-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin: 4px 0 12px 0;
}


.pr-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
}

.pr-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background-color: rgba(0, 0, 0, 0.18);
  border: 1px solid var(--border-color);
  border-radius: 8px;
}

.pr-badge {
  background-color: rgba(204, 255, 0, 0.12);
  color: var(--primary-accent);
  font-size: 11px;
  font-weight: 800;
  padding: 4px 8px;
  border-radius: 6px;
  flex-shrink: 0;
}

.pr-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.pr-exercise {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
}

.pr-detail {
  font-size: 12px;
  color: var(--text-secondary);
}

.pr-date {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.data-table {
  width: 100%;
  margin-top: 12px;
  border-collapse: collapse;
  font-size: 13px;
}

.data-table th {
  text-align: left;
  color: var(--text-secondary);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border-color);
}

.data-table td {
  padding: 6px 8px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.04);
  color: var(--text-primary);
}

/* Recent Top Sets loading placeholder (5 rows) */
.topsets-skeleton {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.topsets-skel-row {
  height: 22px;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}

/* --- Body Weight card --- */
/* The note is a sibling below this row, so the header carries only part of the
   gap — a full 12px here would make heading→note read wider than note→chart. */
.bw-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}

.bw-sub {
  margin: 0 0 12px 0;
}

/* Right-aligned current weight so it reads as the card's headline figure. */
.bw-current {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex-shrink: 0;
}

.bw-current-value {
  font-size: 22px;
  font-weight: 800;
  color: var(--text-primary);
  line-height: 1;
}

.bw-current-date {
  font-size: 11px;
  color: var(--text-secondary);
  margin-top: 4px;
}

/* Weight + date side by side; the Log button spans the full row beneath them —
   comfortable on a narrow phone without wrapping unpredictably.
   The columns are deliberately uneven: a weight is 3–5 characters, a date is a
   full dd/mm/yyyy plus the calendar glyph, so an even split left the date field
   cramped while the weight field ran mostly empty. minmax(0, …) keeps both able
   to shrink below their content on a 320px screen. */
.bw-form {
  display: grid;
  grid-template-columns: minmax(0, 0.72fr) minmax(0, 1.28fr);
  gap: 12px;
  align-items: end;
  margin-top: 16px;
}

.bw-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.bw-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.bw-input {
  width: 100%;
  box-sizing: border-box;
  background-color: var(--bg-surface);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 14px;
  font-weight: 600;
  /* Keep the native date picker's calendar icon + text legible on the dark
     surface (otherwise it renders as dark-on-dark). */
  color-scheme: dark;
}

.bw-input:focus {
  outline: none;
  border-color: var(--primary-accent);
}

/* The native date affordance renders inconsistently — on Chrome/Android it's a
   down chevron (indistinguishable from a select) jammed against the input's right
   edge. Swap it for an explicit calendar glyph pinned a controlled 12px in,
   matching the exercise dropdown's chevron treatment.
   ⚠️ `appearance: none` is the load-bearing line: on Android the chevron is part
   of the control's native chrome, NOT the ::-webkit-calendar-picker-indicator, so
   hiding that pseudo-element alone left the chevron drawn next to the new
   calendar glyph. Same reason .exercise-select needs it. */
.bw-input[type='date'] {
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
  position: relative;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='%23AAAAAA' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='3' y='4' width='18' height='18' rx='2'/%3E%3Cline x1='16' y1='2' x2='16' y2='6'/%3E%3Cline x1='8' y1='2' x2='8' y2='6'/%3E%3Cline x1='3' y1='10' x2='21' y2='10'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 12px center;
  background-size: 16px;
  /* Reserve room for the glyph so the value never runs under it. */
  padding-right: 38px;
}

/* Hide the browser's own icon but keep it as the tap target, stretched over the
   custom glyph — opacity rather than `display: none`, so tapping the right side
   of the field still opens the picker. */
.bw-input[type='date']::-webkit-calendar-picker-indicator {
  position: absolute;
  top: 0;
  right: 0;
  width: 42px;
  height: 100%;
  margin: 0;
  padding: 0;
  opacity: 0;
  cursor: pointer;
}

/* Edge/older WebKit add their own steppers and a clear "×" inside the field. */
.bw-input[type='date']::-webkit-inner-spin-button,
.bw-input[type='date']::-webkit-clear-button {
  display: none;
}

.bw-submit {
  grid-column: 1 / -1;
}

.bw-list {
  list-style: none;
  margin: 16px 0 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.bw-list-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.04);
}

.bw-list-row:first-child {
  border-top: none;
}

.bw-list-date {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.bw-list-weight {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
}

/* Small, unobtrusive delete affordance; enlarges its hit area on tap. */
.bw-delete {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  color: var(--text-secondary);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  transition: border-color 0.18s ease, color 0.18s ease;
}

.bw-delete:hover {
  border-color: var(--danger, #e5484d);
  color: var(--danger, #e5484d);
}

/* Placeholder sizes, measured from the content each one stands in for. */
.sk-tile-label {
  width: 70%;
  height: 9px;
}

.sk-tile-value {
  width: 48px;
  height: 24px;
}

.sk-filter-label {
  width: 60px;
  height: 11px;
}

.sk-filter-select {
  width: 100%;
  max-width: 400px;
  height: 40px;
  border-radius: 8px;
}

.sk-chart-title {
  width: 45%;
  height: 15px;
  margin-bottom: 8px;
}

.sk-chart-subtitle {
  width: 65%;
  height: 12px;
  margin-bottom: 16px;
}

.skel-chart--tall {
  height: 188px;
}
</style>
