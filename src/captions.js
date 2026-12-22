/**
 * Captions, which Drupal keeps in an attribute rather than in the markup.
 *
 * An image caption written in CKEditor is stored as `data-caption` on the
 * `<img>`, and Drupal's `filter_caption` turns it into a `<figure>` with a
 * `<figcaption>` when the field is rendered.
 *
 * CKEditor knows nothing about `data-caption`. It keeps a caption as a
 * `<figcaption>` inside `<figure class="image">`, and drops an attribute it
 * has no schema for. So the value is translated into that shape on the way
 * into the editor, and back on the way out.
 *
 * String work rather than DOM work, because this also has to run in the
 * tests. The one exception is a caption's own markup, in `closeMarkup`.
 */

import { CAPTION_FILTER } from './formats'
import { attribute, findTags } from './markup'

/** What can carry a caption. */
const CAPTIONED = ['img', 'drupal-media']

/** One whitespace character, tested one at a time rather than as a run. */
const WHITESPACE = /\s/

/**
 * How far back the whitespace immediately before `index` runs.
 *
 * Walked rather than matched. A `\s*` written in front of a pattern gives the
 * engine a run it can start inside at every offset, so it costs the square of
 * that run's length, and this markup arrives from a body field. Reading past
 * the start of a string gives `undefined`, which is not whitespace, so the
 * walk stops there without a bound of its own.
 */
function whitespaceStart(text, index) {
  let start = index
  while (WHITESPACE.test(text[start - 1])) start -= 1
  return start
}

/** An attribute's value and the tag without it, or null and the same tag. */
function takeAttribute(tag, name) {
  const found = attribute(tag, name)
  if (!found) return [null, tag]
  const start = whitespaceStart(tag, found.start)
  return [found.value, tag.slice(0, start) + tag.slice(found.end)]
}

/**
 * The same image tag carrying the figure's class and style, and the caption.
 *
 * The tag ends in `>`, because that is how it was found. A self-closing slash
 * and the whitespace in front of it are dropped: Drupal stores the tag the way
 * its own filter writes it.
 *
 * The class goes on the image because Drupal's `filter_caption` moves it to
 * the figure it builds. Dropping it instead would lose the image's style.
 */
function withCaption(tag, figure, text) {
  const [imageStyle, bare] = takeAttribute(tag, 'style')
  const classes = ((attribute(figure, 'class') || {}).value || '')
    .split(WHITESPACE)
    .filter((name) => name && name !== 'image')
    .join(' ')
  const style =
    ((attribute(figure, 'style') || {}).value || '') + (imageStyle || '')
  const close =
    bare[bare.length - 2] === '/' ? bare.length - 2 : bare.length - 1
  return [
    bare.slice(0, whitespaceStart(bare, close)),
    classes && ` class="${classes}"`,
    style && ` style="${style}"`,
    ` data-caption="${encodeAttribute(text)}">`,
  ].join('')
}

/** The named references `encodeAttribute` writes. */
const NAMED = { lt: '<', gt: '>', quot: '"', amp: '&' }

/**
 * An attribute value back into the markup it stands for.
 *
 * A caption is allowed to contain a link or an emphasis, and those arrive here
 * as `&lt;em&gt;`; leaving them encoded would print the tags at the reader.
 *
 * Numeric references are decoded as well as named ones, because what wrote the
 * attribute is not always what reads it: an apostrophe can arrive as `&#39;` or
 * as `&#x27;`, and handling only the first meant every round trip through the
 * editor re-encoded the ampersand of the second. The caption grew an `&amp;`
 * each time, and because the value never came back the same, the field decided
 * on every keystroke that it had changed and pushed itself into the editor
 * again.
 *
 * One pass, so what a reference decodes to is not decoded again: a literal
 * `&amp;lt;` stays the text it is.
 */
export function decodeAttribute(value) {
  return String(value || '').replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|(lt|gt|quot|amp));/gi,
    (reference, decimal, hex, name) => {
      if (name) return NAMED[name.toLowerCase()]
      const code = decimal ? Number(decimal) : parseInt(hex, 16)
      // Past the last character there is nothing to decode to.
      return code <= 0x10ffff ? String.fromCodePoint(code) : reference
    }
  )
}

/**
 * The same caption, in the shape CKEditor works in.
 *
 * CKEditor keeps a caption as a `<figcaption>` inside `<figure class="image">`
 * and knows nothing about `data-caption`: an attribute it has no schema for is
 * dropped on the way in, so an article opened for editing came back with every
 * caption gone, silently, and saving that would have kept the loss.
 *
 * Translated here rather than in a downcast converter. Doing it in the pipeline
 * means overriding the converter that builds the image's figure, which is one
 * that fills slots, and CKEditor answers `conversion-slot-filter-incomplete`.
 * A pair of string transforms either side of the editor does the same job in a
 * place that can be tested without starting one, which is how the file URLs are
 * already handled.
 *
 * A link around nothing but the image moves inside the figure with it, which
 * is where CKEditor reads one. Left outside, the link ends up in the caption.
 */
export function toEditorCaptions(html) {
  if (!html || !/data-caption/i.test(html)) return html

  const text = String(html)
  const tags = findTags(text)
  let out = ''
  let at = 0
  tags.forEach((tag, i) => {
    if (tag.close || !CAPTIONED.includes(tag.name)) return
    let [caption, stripped] = takeAttribute(tag.text, 'data-caption')
    if (caption === null) return

    let { start, end } = tag
    let [classes, style] = [null, null]
    if (tag.name === 'img') {
      ;[classes, stripped] = takeAttribute(stripped, 'class')
      ;[style, stripped] = takeAttribute(stripped, 'style')
    }
    if (isLinked(text, tags, i)) {
      start = tags[i - 1].start
      end = tags[i + 1].end
      stripped = tags[i - 1].text + stripped + tags[i + 1].text
    }
    const open = `<figure class="${['image', classes].filter(Boolean).join(' ')}"${style ? ` style="${style}"` : ''}>`
    out += `${text.slice(at, start)}${open}${stripped}<figcaption>${closeMarkup(decodeAttribute(caption))}</figcaption></figure>`
    at = end
  })
  return out + text.slice(at)
}

/**
 * A caption with everything it opens closed again.
 *
 * A comment or a tag left open in the attribute would otherwise take the rest
 * of the field into the caption, and the editor would delete it. Parsed on its
 * own, as Drupal's editor does. A caption with no markup is left as it is.
 */
function closeMarkup(caption) {
  if (!caption.includes('<')) return caption
  return new DOMParser().parseFromString(caption, 'text/html').body.innerHTML
}

/** Whether there is nothing but whitespace between two tags. */
function touching(text, before, after) {
  return Boolean(before && after) && !text.slice(before.end, after.start).trim()
}

/** Whether the tag at `i` is all that its link contains. */
function isLinked(text, tags, i) {
  const [before, tag, after] = [tags[i - 1], tags[i], tags[i + 1]]
  return (
    touching(text, before, tag) &&
    touching(text, tag, after) &&
    before.name === 'a' &&
    !before.close &&
    after.name === 'a' &&
    after.close
  )
}

/**
 * The captioned figure that opens at `i`, or null when it is not one.
 *
 * CKEditor writes the image, or a link around it, then the caption, and
 * nothing else.
 */
function captionedFigure(text, tags, i) {
  const figure = tags[i]
  if (figure.name !== 'figure' || figure.close) return null
  const classes = (attribute(figure.text, 'class') || {}).value || ''
  if (!classes.split(WHITESPACE).includes('image')) return null

  let last = figure
  let next = i + 1
  const take = (name, close) => {
    const tag = tags[next]
    if (!tag || tag.name !== name || tag.close !== close) return null
    if (!touching(text, last, tag)) return null
    next += 1
    last = tag
    return tag
  }
  const link = take('a', false)
  const img = take('img', false)
  const unlink = link && take('a', true)
  const open = img && (!link || unlink) && take('figcaption', false)
  if (!open) return null

  // The caption's own tags, up to its end. A figure's end first means the
  // caption was never closed.
  while (tags[next] && !['figcaption', 'figure'].includes(tags[next].name))
    next += 1
  const close = tags[next]
  const end = tags[next + 1]
  if (!close || close.name !== 'figcaption' || !close.close) return null
  if (!touching(text, close, end) || end.name !== 'figure' || !end.close)
    return null
  return {
    img: img.text,
    link: link ? link.text : '',
    unlink: link ? unlink.text : '',
    // CKEditor fills an empty caption with `&nbsp;`.
    caption: text
      .slice(open.end, close.start)
      .replace(/^(?:&nbsp;)+$/, '')
      .trim(),
    captionStart: open.start,
    captionEnd: close.end,
    end: end.end,
  }
}

/**
 * The reverse, for anything on its way back out of the editor.
 *
 * A figure with no caption in it is left alone rather than unwrapped: that is
 * CKEditor's own markup for a plain block image, and Drupal stores it as such.
 * An empty caption is dropped, so the figure is one of those.
 */
export function fromEditorCaptions(html) {
  if (!html || !String(html).includes('<figcaption')) return html

  const text = String(html)
  const tags = findTags(text)
  let out = ''
  let at = 0
  tags.forEach((tag, i) => {
    const found = captionedFigure(text, tags, i)
    if (!found) return
    if (!found.caption) {
      out += text.slice(at, found.captionStart)
      at = found.captionEnd
      return
    }
    const image = withCaption(found.img, tag.text, found.caption)
    out += text.slice(at, tag.start) + found.link + image + found.unlink
    at = found.end
  })
  return out + text.slice(at)
}

/** The inverse of `decodeAttribute`, for putting markup back into an attribute. */
export function encodeAttribute(value) {
  return String(value || '')
    .split('&')
    .join('&amp;')
    .split('<')
    .join('&lt;')
    .split('>')
    .join('&gt;')
    .split('"')
    .join('&quot;')
}

/**
 * Whether captions belong in an attribute for this format.
 *
 * Only when Drupal will build the figure back. Writing `data-caption` into a
 * format that does not run `filter_caption` puts the words somewhere nothing
 * reads: the picture renders, the caption is gone, and no error is raised
 * anywhere. Leaving the editor's own `<figcaption>` alone is the safe answer,
 * because that at least renders as itself.
 *
 * Unknown formats are treated as running it. Every format that ships with
 * Drupal and permits images runs it, and the alternative default silently
 * changes how existing content is stored the first time a format cannot be
 * looked up.
 */
export function captionsAreAttributes(filters, format) {
  const known = (filters || {})[format]
  if (!Array.isArray(known)) return true
  return known.includes(CAPTION_FILTER)
}
