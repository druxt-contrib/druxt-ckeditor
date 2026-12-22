/**
 * Content images, addressed for the editor and for Drupal.
 *
 * An image inserted into a body field through CKEditor is a Drupal file, and
 * Drupal writes its own URL into the markup: `/sites/default/files/...`. That
 * URL is served by Drupal, not by the frontend. Inside the editor it has to
 * point somewhere the browser can fetch, and on the way back out it has to
 * be what Drupal stores. Pure, so the rewriting is testable without an editor.
 */

import { mapTags } from './markup'
import { withoutTrailingSlash } from './url'

/** Where Drupal serves public files from. */
export const DRUPAL_FILES = '/sites/default/files/'

/**
 * Point markup at another copy of the same files.
 *
 * `from` is one prefix or several, and a URL is rewritten once. Only quoted
 * attribute values starting with one are touched, so the same
 * path quoted in the text stays what the author wrote. An absolute
 * URL to somewhere else is somebody linking to another site's image, and
 * rewriting that would break it. Both quote styles, because what is in the
 * field is whatever the editor wrote, and Drupal's own filters are not
 * consistent about it.
 */
export function rewriteFileUrls(html, { from, to } = {}) {
  const prefixes = [from].flat().filter(Boolean)
  if (!html || !prefixes.length || !to) return html
  // Longest first, so of two that match, the more exact one is replaced.
  const any = prefixes
    .sort((a, b) => b.length - a.length)
    .map((prefix) => prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')
  const start = new RegExp(`(["'])(?:${any})`, 'g')
  return mapTags(String(html), (tag) =>
    tag.replace(start, (match, quote) => quote + to)
  )
}

/** Whether a path is one of Drupal's public files. */
export function isDrupalFile(url, from = DRUPAL_FILES) {
  return String(url || '').includes(from)
}

/** A backend's origin with no trailing slash, or null. */
function origin(backendUrl) {
  return backendUrl ? withoutTrailingSlash(backendUrl) : null
}

/**
 * A body image, addressed so the editor can show it.
 *
 * `to` is where the site serves its own copy of the files, when it has one.
 * Without it, the backend serves the originals, so the path is made absolute
 * against `backendUrl`. With neither, the markup is left alone: the picture
 * is broken in the editor, but the markup is not changed.
 */
export function editorFileUrls(
  html,
  { from = DRUPAL_FILES, to = null, backendUrl = null } = {}
) {
  const base = origin(backendUrl)
  const target = to || (base ? `${base}${from}` : null)
  return rewriteFileUrls(html, { from, to: target })
}

/**
 * And back to what Drupal stores, whichever copy the editor was shown.
 *
 * Both forms fold back: the site's copy, for images the author already had,
 * and the backend's absolute URL, for ones just uploaded. An absolute URL in
 * stored content would bake one backend's address into it.
 */
export function storedFileUrls(
  html,
  { from = DRUPAL_FILES, to = null, backendUrl = null } = {}
) {
  const base = origin(backendUrl)
  return rewriteFileUrls(html, {
    from: [base && `${base}${from}`, to],
    to: from,
  })
}
