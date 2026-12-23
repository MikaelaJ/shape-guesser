// A short list of words that can't be in a name on the public board, in
// English and Swedish. It catches the obvious cases; anything it misses
// can be removed by hand (see "The server" in README.md).
//
// A word list always trades misses against false alarms, so there are two
// kinds of entry:
// - ANYWHERE: words that don't occur inside innocent words, matched
//   anywhere in the name ("fuckface").
// - WHOLE_WORDS: words that do ("cunt" is in Scunthorpe, "dick" in
//   Dickens, "rape" in grape, "nazi" in Nazir, "kuk" in Kukkonen), so
//   they only count as a word of their own.
//
// The usual disguises are undone first: digits and symbols for letters
// (sh1t, a$$), accents (fück), repeated letters (fuuuck) and gaps
// (f.u.c.k, f u c k). Repeats are matched rather than removed, so a slur
// with a double letter doesn't turn into a country (Niger).

const ANYWHERE = [
  // English
  'fuck',
  'motherfuck',
  'bitch',
  'nigger',
  'nigga',
  'faggot',
  'hitler',
  'porn',
  'pedophile',
  'paedophile',
  'killyourself',
  // Swedish
  'knull',
  'fitta',
  'svartskalle',
  'pedofil',
  'horunge',
]

const WHOLE_WORDS = [
  // English
  'shit',
  'cunt',
  'cunts',
  'ass',
  'asshole',
  'arse',
  'dick',
  'dicks',
  'cock',
  'cocks',
  'pussy',
  'whore',
  'slut',
  'rape',
  'rapist',
  'nazi',
  'nazis',
  'retard',
  'fag',
  'kike',
  'spic',
  'chink',
  'tranny',
  'pedo',
  'kys',
  'wank',
  'wanker',
  'twat',
  // Swedish
  'kuk',
  'hora',
  'neger',
  'blatte',
  'runka',
  'mongo',
  'jävla',
]

// Innocent words that contain an ANYWHERE word, taken out before matching
const EXCEPTIONS = ['snigger']

// Digits and symbols that stand in for letters
const LOOK_ALIKES: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '!': 'i',
  '|': 'i',
  '3': 'e',
  '4': 'a',
  '@': 'a',
  '5': 's',
  $: 's',
  '7': 't',
  '+': 't',
  '8': 'b',
}

// Lower case, accents off, look-alikes swapped for their letters
function plain(text: string) {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[0-9!|@$+]/g, (c) => LOOK_ALIKES[c] ?? c)
}

// Each letter can repeat: "fuck" also matches "fuuuck"
const pattern = (word: string) => [...plain(word)].map((c) => `${c}+`).join('')

const ANYWHERE_RE = new RegExp(ANYWHERE.map(pattern).join('|'), 'u')
const EXCEPTIONS_RE = new RegExp(EXCEPTIONS.map(pattern).join('|'), 'gu')
const WHOLE_WORD_RE = new RegExp(`^(?:${WHOLE_WORDS.map(pattern).join('|')})$`, 'u')

export function isOffensive(name: string) {
  const text = plain(name)
  const lettersOnly = text.replace(/[^\p{L}]/gu, '')
  if (ANYWHERE_RE.test(lettersOnly.replace(EXCEPTIONS_RE, ''))) return true
  // Word by word, and the whole name with its gaps closed ("f u c k")
  const words = text.split(/[^\p{L}]+/u).filter(Boolean)
  return [...words, lettersOnly].some((word) => WHOLE_WORD_RE.test(word))
}
