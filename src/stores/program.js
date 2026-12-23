import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '../api'
import { useExerciseStore } from './exercise'
import { useToastStore } from './toast'
import { buildProgramFile, downloadProgramFile, programFileName, parseProgramFile } from '../utils/programFile'

export const FAMOUS_PROGRAMS = [
  {
    id: 'tpl-ppl',
    name: 'Push / Pull / Legs',
    description: 'Classic 3-day program focusing on movement patterns.',
    days: ['Push', 'Pull', 'Legs']
  },
  {
    id: 'tpl-bro',
    name: 'Bro Program',
    description: '5-day program hitting one muscle group per day.',
    days: ['Chest', 'Back', 'Legs', 'Shoulders', 'Arms']
  },
  {
    id: 'tpl-upper-lower',
    name: 'Upper / Lower',
    description: '4-day program alternating upper and lower body.',
    days: ['Upper 1', 'Lower 1', 'Upper 2', 'Lower 2']
  },
  {
    id: 'tpl-full-body',
    name: 'Full Body',
    description: '3-day program hitting the whole body each session.',
    days: ['Full Body A', 'Full Body B', 'Full Body C']
  }
]

const PRESCRIPTION_KEYS = ['target_sets', 'rep_range_min', 'rep_range_max', 'target_rpe', 'rest_seconds', 'notes', 'group_type', 'group_key']

// Normalize an API day into the local shape. Prescriptions live on the
// pivot per exercise; locally we keep them keyed by exercise id.
function mapApiDay(d, programId) {
  const prescriptions = {}
  d.exercises.forEach(e => {
    if (e.pivot) {
      const rx = {}
      PRESCRIPTION_KEYS.forEach(k => {
        if (e.pivot[k] !== null && e.pivot[k] !== undefined) rx[k] = e.pivot[k]
      })
      if (Object.keys(rx).length > 0) prescriptions[e.id] = rx
    }
  })
  return {
    id: d.id,
    program_id: programId,
    day_name: d.day_name,
    display_order: d.display_order,
    last_performed_at: d.last_performed_at ?? null,
    exercises: d.exercises.map(e => e.id),
    prescriptions
  }
}

// Build the exercises payload for a day, dropping empty prescription values.
function dayExercisesPayload(d) {
  return d.exercises.map(exId => {
    const entry = { exercise_id: exId }
    const rx = d.prescriptions?.[exId] || {}
    PRESCRIPTION_KEYS.forEach(k => {
      const v = rx[k]
      if (v !== '' && v !== null && v !== undefined) entry[k] = v
    })
    return entry
  })
}

// The local "program meta" shape kept in user_programs (no days).
function programMeta(apiProgram) {
  return {
    id: apiProgram.id,
    name: apiProgram.name,
    is_active: apiProgram.is_active,
    is_public: apiProgram.is_public,
    created_at: apiProgram.created_at
  }
}

// Merge a day's exercise objects into the shared exercise store, deduped by id.
function mergeDayExercises(exerciseStore, day) {
  day.exercises.forEach(e => {
    if (!exerciseStore.exercises.some(ex => ex.id === e.id)) {
      exerciseStore.exercises.push(e)
    }
  })
}

export const useProgramStore = defineStore('program', () => {
  const user_programs = ref([])
  const program_days = ref([])
  const loading = ref(false)
  const draftProgram = ref(null)
  const fetchedprogramIds = ref(new Set())
  const isListLoaded = ref(false)

  const STALE_AFTER_MS = 60000
  let lastLoadedAt = 0

  async function fetchPrograms(force = false) {
    // Serve the cache while fresh; quietly revalidate once it's stale.
    if (!force && isListLoaded.value && Date.now() - lastLoadedAt < STALE_AFTER_MS) return
    loading.value = true
    try {
      const response = await api.get('/programs', { suppressErrorToast: true })
      const programsData = response.data.data

      user_programs.value = programsData.map(programMeta)

      const exerciseStore = useExerciseStore()
      let allDays = []
      programsData.forEach(program => {
        fetchedprogramIds.value.add(String(program.id))

        program.days.forEach(d => {
          mergeDayExercises(exerciseStore, d)
          allDays.push(mapApiDay(d, program.id))
        })
      })
      program_days.value = allDays
      isListLoaded.value = true
      lastLoadedAt = Date.now()
    } catch (e) {
      console.error(e)
      useToastStore().error('Could not load your programs. Pull to retry or check your connection.')
    } finally {
      loading.value = false
    }
  }

  async function fetchSingleProgram(programId, force = false) {
    const idStr = String(programId)
    if (!force && fetchedprogramIds.value.has(idStr)) return
    
    loading.value = true
    try {
      const response = await api.get(`/programs/${programId}`)
      ingestProgram(response.data.data)
    } catch (e) {
      console.error(e)
    } finally {
      loading.value = false
    }
  }

  async function fetchSingleProgramByDay(dayId) {
    if (program_days.value.some(d => String(d.id) === String(dayId))) return
    
    loading.value = true
    try {
      const response = await api.get(`/programs/by-day/${dayId}`, { suppressErrorToast: true })
      ingestProgram(response.data.data)
    } catch (e) {
      console.error(e)
      useToastStore().error('Could not load this workout day.')
    } finally {
      loading.value = false
    }
  }

  async function setActiveProgram(programId) {
    const originalPrograms = JSON.parse(JSON.stringify(user_programs.value))

    // Optimistically update local active states instantly
    user_programs.value.forEach(program => {
      program.is_active = (String(program.id) === String(programId))
    })

    try {
      await api.put(`/programs/${programId}`, { is_active: true }, { suppressErrorToast: true })
    } catch (e) {
      console.error("Failed to set active Program on server, rolling back:", e)
      user_programs.value = originalPrograms
      useToastStore().error('Could not activate the program — change was reverted.')
    }
  }

  function initDraftFromTemplate(template) {
    draftProgram.value = {
      id: 'draft',
      name: template.name,
      is_active: true,
      days: template.days.map((dayName, index) => ({
        id: 'day-draft-' + Date.now() + '-' + index,
        program_id: 'draft',
        day_name: dayName,
        display_order: index + 1,
        exercises: [],
        prescriptions: {}
      }))
    }
  }

  function initDraftCustom(name) {
    draftProgram.value = {
      id: 'draft',
      name: name || 'Custom Program',
      is_active: true,
      days: []
    }
  }

  async function saveNewProgram(draftProgramData) {
    const payload = {
      name: draftProgramData.name,
      is_active: false,
      // Private unless the builder's visibility toggle was deliberately flipped.
      is_public: draftProgramData.is_public ?? false,
      days: draftProgramData.days.map((d, index) => ({
        day_name: d.day_name,
        display_order: index + 1,
        exercises: dayExercisesPayload(d)
      }))
    }

    const response = await api.post('/programs', payload)
    const newProgram = response.data.data

    ingestProgram(newProgram)

    draftProgram.value = null
    return newProgram
  }

  async function deleteProgram(programId) {
    try {
      await api.delete(`/programs/${programId}`, { suppressErrorToast: true })
      
      user_programs.value = user_programs.value.filter(program => String(program.id) !== String(programId))
      program_days.value = program_days.value.filter(d => String(d.program_id) !== String(programId))
      fetchedprogramIds.value.delete(String(programId))
    } catch (e) {
      console.error(e)
      useToastStore().error('Could not delete the program.')
      throw e
    }
  }

  async function syncProgramDays(programId, { name, is_public, days: draftDays }) {
    const program = user_programs.value.find(candidate => candidate.id === programId)
    if (!program) return null

    const payload = {
      name: name || program.name,
      is_active: program.is_active,
      // A missing flag must never silently publish — fall back to private.
      is_public: is_public ?? false,
      days: draftDays.map((d, index) => {
        const payloadDay = {
          day_name: d.day_name,
          display_order: index + 1,
          exercises: dayExercisesPayload(d)
        }
        // If it has a real DB ID, include it so we don't recreate it
        if (typeof d.id === 'number' || (typeof d.id === 'string' && !d.id.startsWith('local-') && !d.id.startsWith('day-draft-'))) {
          payloadDay.id = d.id;
        }
        return payloadDay;
      })
    }

    const response = await api.put(`/programs/${programId}`, payload)
    ingestProgram(response.data.data)
    return response.data.data
  }

  // Download one of the user's programs as a portable file. Built from local
  // state — no request — so this works offline. Exercise names come from the
  // exercise store, which fetchPrograms already populates for every day.
  function exportProgram(programId) {
    const program = user_programs.value.find(p => String(p.id) === String(programId))
    if (!program) return

    const days = program_days.value
      .filter(d => String(d.program_id) === String(programId))
      .sort((a, b) => a.display_order - b.display_order)

    const exerciseStore = useExerciseStore()
    const contents = buildProgramFile(program, days, id =>
      exerciseStore.exercises.find(e => String(e.id) === String(id))
    )

    downloadProgramFile(contents, programFileName(program.name))
    useToastStore().success('Program exported.')
  }

  // Copy one of the user's own programs as a starting point for a variation.
  // The server does the deep copy (days + prescriptions) and returns the new
  // program, which ingestProgram drops straight into local state so it shows up
  // without waiting for the list cache to revalidate. The copy lands private and
  // inactive, so this never unseats the program they're currently training.
  async function duplicateProgram(programId) {
    const toast = useToastStore()

    try {
      const response = await api.post(`/programs/${programId}/duplicate`, {}, { suppressErrorToast: true })
      const copy = response.data.data
      ingestProgram(copy)
      toast.success(`"${copy.name}" created.`)
      return copy
    } catch (e) {
      console.error(e)
      toast.error('Could not duplicate the program.')
      return null
    }
  }

  // Create a program from a file the user picked. The server resolves exercise
  // names against the catalog and rejects anything it can't match, so a bad file
  // surfaces as a validation message rather than a half-built program.
  async function importProgram(file) {
    const toast = useToastStore()
    let payload
    try {
      payload = parseProgramFile(await file.text())
    } catch (e) {
      toast.error(e.message)
      return null
    }

    try {
      const response = await api.post('/programs/import', payload, { suppressErrorToast: true })
      const imported = response.data.data
      ingestProgram(imported)
      toast.success(`"${imported.name}" imported.`)
      return imported
    } catch (e) {
      console.error(e)
      const errors = e.response?.data?.errors
      // Surface the server's specific complaint (unknown exercises, bad
      // version, …) instead of a generic failure.
      const message = errors ? Object.values(errors).flat()[0] : null
      toast.error(message || 'Could not import that program file.')
      return null
    }
  }

  // Insert a program returned fresh from the API (e.g. a Discover clone) into
  // local state so it appears in the user's programs immediately, without
  // waiting for the list cache to revalidate.
  function ingestProgram(apiProgram) {
    const meta = programMeta(apiProgram)
    const idx = user_programs.value.findIndex(item => String(item.id) === String(apiProgram.id))
    if (idx !== -1) user_programs.value[idx] = meta
    else user_programs.value.push(meta)

    program_days.value = program_days.value.filter(d => String(d.program_id) !== String(apiProgram.id))

    const exerciseStore = useExerciseStore()
    ;(apiProgram.days || []).forEach(d => {
      mergeDayExercises(exerciseStore, d)
      program_days.value.push(mapApiDay(d, apiProgram.id))
    })

    fetchedprogramIds.value.add(String(apiProgram.id))
  }

  function reset() {
    user_programs.value = []
    program_days.value = []
    draftProgram.value = null
    fetchedprogramIds.value.clear()
    isListLoaded.value = false
  }

  return { 
    user_programs, 
    program_days, 
    loading,
    draftProgram,
    isListLoaded,
    fetchPrograms,
    fetchSingleProgram,
    fetchSingleProgramByDay,
    setActiveProgram,
    initDraftFromTemplate,
    initDraftCustom,
    saveNewProgram,
    deleteProgram,
    syncProgramDays,
    exportProgram,
    importProgram,
    duplicateProgram,
    ingestProgram,
    reset
  }
})
