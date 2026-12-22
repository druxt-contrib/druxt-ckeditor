/**
 * Finding the tags in a body field's markup.
 *
 * `<[^>]*>` is not enough. `>` is legal inside a quoted attribute, so that
 * pattern ends `<img alt="a > b" data-caption="Hi">` before the caption. The
 * text is walked instead, once, so the cost is the length of the field.
 */

/** One whitespace character, tested one at a time rather than as a run. */
const WHITESPACE = /\s/

/** A tag's name, with the slash of a closing tag. */
const NAME = /^<(\/?)([a-z][^\s/>]*)/i

/** Where the tag at `start` ends, or 0 when nothing closes it. */
function tagEnd(html, start) {
  let quote = null
  let last = ''
  for (let i = start + 1; i < html.length; i += 1) {
    const char = html[i]
    if (quote) {
      if (char === quote) quote = null
    } else if (char === '>') {
      return i + 1
    } else if ((char === '"' || char === "'") && last === '=') {
      quote = char
    }
    if (!WHITESPACE.test(char)) last = char
  }
  return 0
}

/** Every tag in order: `{ name, close, start, end, text }`. */
export function findTags(html) {
  const tags = []
  let start = html.indexOf('<')
  while (start !== -1) {
    let end = start + 1
    if (html.startsWith('<!--', start)) {
      const close = html.indexOf('-->', start)
      if (close === -1) break
      end = close
    } else if (/[a-z/]/i.test(html[end] || '')) {
      end = tagEnd(html, start)
      if (!end) break
      const text = html.slice(start, end)
      const named = NAME.exec(text)
      if (named)
        tags.push({
          name: named[2].toLowerCase(),
          close: Boolean(named[1]),
          start,
          end,
          text,
        })
    }
    start = html.indexOf('<', end)
  }
  return tags
}

/** The same markup with each tag replaced, and the text between them kept. */
export function mapTags(html, replace) {
  let out = ''
  let at = 0
  for (const { start, end, text } of findTags(html)) {
    out += html.slice(at, start) + replace(text)
    at = end
  }
  return out + html.slice(at)
}

/**
 * One attribute of a tag, `{ value, start, end }`, or null.
 *
 * The attributes are read in order, so a name inside another attribute's
 * value is not taken for the attribute. A double quote in the value comes back
 * as `&quot;`, so the value can be written inside double quotes.
 */
export function attribute(tag, name) {
  const pattern = /([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g
  pattern.lastIndex = NAME.exec(tag)[0].length
  let found
  while ((found = pattern.exec(tag))) {
    if (found[1].toLowerCase() !== name) continue
    const raw = found[2] || ''
    const value = /^["']/.test(raw) ? raw.slice(1, -1) : raw
    return {
      value: value.split('"').join('&quot;'),
      start: found.index,
      end: found.index + found[0].length,
    }
  }
  return null
}
