import { readFileSync } from 'node:fs'

// Only fields used by the public card. New private manifest fields never enter SSR or client chunks.
const publicFields = [
  'id', 'isVip', 'title', 'version', 'date', 'tag', 'desc', 'imgName', 'type', 'author', 'avatarName'
]

export function publicCards(cards) {
  return cards.map(card => Object.fromEntries(
    publicFields.filter(field => Object.hasOwn(card, field)).map(field => [field, card[field]])
  ))
}

export default {
  watch: ['../../json/tool.json'],
  load() {
    const manifest = new URL('../../json/tool.json', import.meta.url)
    return publicCards(JSON.parse(readFileSync(manifest, 'utf8')))
  }
}
