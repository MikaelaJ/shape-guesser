/// <reference types="svelte" />

interface ImportMetaEnv {
  // The leaderboard server's address, e.g. https://outlinr.example.workers.dev.
  // Not set: no leaderboard (see App.svelte).
  readonly VITE_SERVER_URL?: string
}
