// Keep case until after detecting acronym tokens from the actual CZone label.
// Ordinary words are never joined or split, and the original slug is untouched.
const cleanName = (name) => name.replace(/[_-]+/g, ' ').trim()
const isAcronym = (word) => /^[A-Z]{2,}$/.test(word)
const letters = (word) => [...word.toLowerCase()]

function spellAcronyms(name) {
  return cleanName(name).split(/\s+/).map((word) =>
    isAcronym(word) ? letters(word).join(' ') : word
  ).join(' ')
}

function matchesEquipmentName(label, wanted, normalize) {
  const name = cleanName(label)
  if (normalize(name) === wanted) return true
  const words = name.split(/\s+/)
  if (!wanted || !words.some(isAcronym)) return false

  // Match each complete word in order, accepting joined or spelled forms
  // independently for each uppercase word (e.g. DC USB Outlet).
  const target = wanted.split(' ')
  let offset = 0
  for (const word of words) {
    const joined = normalize(word).split(' ').filter(Boolean)
    const forms = isAcronym(word) ? [joined, letters(word)] : [joined]
    const match = forms.find((form) =>
      form.every((part, i) => target[offset + i] === part)
    )
    if (!match) return false
    offset += match.length
  }
  return offset === target.length
}

// TTS only: preserve punctuation and the original case of ordinary words.
// Do not run cleanName here: it would remove meaningful hyphens/underscores
// and alter whole answers rather than just spelling complete uppercase words.
function spellSpeechAcronyms(text) {
  return text.replace(/\b[A-Z]{2,}\b/g, (word) => [...word].join(' '))
}

module.exports = { cleanName, spellAcronyms, matchesEquipmentName, spellSpeechAcronyms }
