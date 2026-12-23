import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '../api'

export const useExerciseStore = defineStore('exercise', () => {
  const exercises = ref([]) // Global dictionary for background views (never cleared on search)
  const catalog = ref([])   // Active list for modal selection (reset on search/pagination)
  const loading = ref(false)
  const isLoaded = ref(false)
  const exercisePage = ref(1)
  const exerciseHasMore = ref(true)
  const searchQuery = ref('')
  // Bumped by every fetch and catalog reset, so an older answer that arrives
  // late is dropped.
  let latestRequest = 0

  const fetchExercises = async (reset = false, isScroll = false) => {
    // A reload (new search) always goes ahead; anything else waits its turn.
    if (loading.value && !reset) return
    if (!reset && !isScroll && isLoaded.value) return

    const requestId = ++latestRequest
    loading.value = true
    try {
      if (reset) {
        exercisePage.value = 1
        catalog.value = []
        exerciseHasMore.value = true
        isLoaded.value = false
      } else if (!isScroll && !isLoaded.value) {
        exercisePage.value = 1
        catalog.value = []
        exerciseHasMore.value = true
      }

      const response = await api.get('/exercises', {
        params: {
          page: exercisePage.value,
          search: searchQuery.value || undefined
        }
      })

      if (requestId !== latestRequest) return

      const newExercises = response.data.data
      const meta = response.data.meta

      // 1. Merge into global dictionary (exercises) to keep lookups working
      const mergedDict = [...exercises.value]
      newExercises.forEach(e => {
        const idx = mergedDict.findIndex(ex => ex.id === e.id)
        if (idx > -1) {
          mergedDict[idx] = e
        } else {
          mergedDict.push(e)
        }
      })
      exercises.value = mergedDict

      // 2. Merge/append into active modal catalog
      const mergedCatalog = [...catalog.value]
      newExercises.forEach(e => {
        const idx = mergedCatalog.findIndex(ex => ex.id === e.id)
        if (idx > -1) {
          mergedCatalog[idx] = e
        } else {
          mergedCatalog.push(e)
        }
      })
      catalog.value = mergedCatalog

      const currentPage = meta?.current_page || 1
      const lastPage = meta?.last_page || 1

      if (currentPage >= lastPage || newExercises.length < 30) {
        exerciseHasMore.value = false
      } else {
        exercisePage.value++
      }
      isLoaded.value = true
    } catch (e) {
      if (requestId !== latestRequest) return
      console.error(e)
      exerciseHasMore.value = false
    } finally {
      if (requestId === latestRequest) loading.value = false
    }
  }

  // Clear the SEARCH state only, so the picker reopens on a clean, unfiltered
  // first page.
  //
  // ⚠️ Deliberately leaves `exercises` (the dictionary) alone — see its comment
  // above: never cleared on search. Every background view resolves exercise ids
  // through it (the builder's day lists, ActiveWorkout, PR names), so wiping it
  // here blanks them all. That is exactly the bug this split fixes: the picker
  // called reset() on close-after-search, and S26 had quietly turned reset()
  // into the logout teardown.
  const resetCatalog = () => {
    latestRequest++
    loading.value = false
    catalog.value = []
    isLoaded.value = false
    exercisePage.value = 1
    exerciseHasMore.value = true
    searchQuery.value = ''
  }

  // Full teardown — logout / account switch ONLY (resetAllStores).
  //
  // Clearing the dictionary is the point: it can hold exercises merged from the
  // previous account's program days (including their pending contributions),
  // which must not leak into whoever logs in next on this device. Anything that
  // is not a session teardown wants resetCatalog() instead.
  const reset = () => {
    exercises.value = []
    resetCatalog()
  }

  return {
    exercises,
    catalog,
    loading,
    isLoaded,
    exercisePage,
    exerciseHasMore,
    searchQuery,
    fetchExercises,
    resetCatalog,
    reset
  }
})
