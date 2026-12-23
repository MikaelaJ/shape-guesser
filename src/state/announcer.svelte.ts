// Screen reader announcements, read out by the polite live region in
// App.svelte. One shared message, so announcements from the game and from
// the panels never talk over each other.
export class Announcer {
  message = $state('')

  // The zero-width space makes a repeated message count as new, so it's
  // read out again
  say = (message: string) => {
    this.message = this.message === message ? `${message}​` : message
  }
}
