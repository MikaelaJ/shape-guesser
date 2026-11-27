import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

// Tests run in Node, which Vite treats like a server: Svelte code would be
// compiled for the server and use Svelte's server runtime, where $effect
// never runs. Under Vitest, compile for the browser and use the browser
// runtime instead, so state/*.svelte.test.ts can test effects, like the
// game's clock. The tests stub the little DOM they need.
const testing = Boolean(process.env.VITEST)

// The game is served from mikaelajohansson.com/outlinr/, so every
// asset path starts with that.
export default defineConfig({
  base: '/outlinr/',
  plugins: [
    svelte({
      dynamicCompileOptions: () => (testing ? { generate: 'client' } : undefined),
    }),
  ],
  ssr: testing
    ? { resolve: { conditions: ['browser'], externalConditions: ['browser'] } }
    : undefined,
})
