// A setting remembered in localStorage, when the browser allows it.
// Read and set it through `.current`, like Svelte's own MediaQuery.
export class StoredBoolean {
  #key: string
  #value: boolean

  constructor(key: string, initial: boolean) {
    this.#key = key
    this.#value = $state(read(key, initial))
  }

  get current() {
    return this.#value
  }

  set current(next: boolean) {
    this.#value = next
    try {
      localStorage.setItem(this.#key, String(next))
    } catch {
      // Storage blocked - the setting just isn't remembered
    }
  }
}

// localStorage can hold anything (an old version, a browser extension, a
// curious player), so only 'true' and 'false' count. Anything else, or
// storage that's blocked, gives the default.
function read(key: string, initial: boolean) {
  try {
    const stored = localStorage.getItem(key)
    if (stored === 'true') return true
    if (stored === 'false') return false
  } catch {
    // Storage blocked
  }
  return initial
}

// A text value remembered in localStorage, or null. Like the settings,
// it's untrusted: `valid` decides what counts, anything else is null.
export function readText(key: string, valid: (value: string) => boolean): string | null {
  try {
    const stored = localStorage.getItem(key)
    return stored !== null && valid(stored) ? stored : null
  } catch {
    return null
  }
}

export function writeText(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage blocked - it just isn't remembered
  }
}
