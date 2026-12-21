export interface PlanningPreferences {
  goal: string
  start: string
  end: string
  weekdays: boolean
}

export function validPreferences(value: unknown): value is PlanningPreferences {
  const p = value as Partial<PlanningPreferences> | null
  const clock = /^(?:[01]\d|2[0-3]):(?:00|15|30|45)$/
  return !!p && typeof p.goal === 'string' && p.goal.length <= 160 && typeof p.weekdays === 'boolean' &&
    typeof p.start === 'string' && clock.test(p.start) && typeof p.end === 'string' && clock.test(p.end) && p.start < p.end
}

const key = (id: string) => 'planflow-planning-preferences-v1:' + id

export function loadPreferences(id: string | null): PlanningPreferences | undefined {
  if (!id) return
  try {
    const stored = JSON.parse(localStorage.getItem(key(id)) || 'null')
    if (validPreferences(stored)) {
      const { goal, start, end, weekdays } = stored
      return { goal, start, end, weekdays }
    }
  } catch { return }
}

export function savePreferences(id: string, preferences?: PlanningPreferences) {
  if (preferences) localStorage.setItem(key(id), JSON.stringify(preferences))
  else localStorage.removeItem(key(id))
}
