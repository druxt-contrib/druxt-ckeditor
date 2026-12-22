/**
 * Putting an image into the body from the browser.
 *
 * CKEditor knows how to take a dropped file and where to put the picture; it
 * does not know where the bytes go. That is an upload adapter, and without one
 * the image button is a button that fails. Drupal ships its own adapter that
 * posts behind a cookie session, which is no use here: a decoupled frontend
 * authenticates with a bearer token, held and refreshed by the Druxt client
 * once a site adds the druxt-auth module.
 *
 * So the bytes go over JSON:API through that client's axios, the same way
 * `upload.js` describes, and the markup that comes out is the markup Drupal's
 * own editor writes.
 *
 * Two things about that markup matter, both established against a running
 * Drupal rather than from the documentation.
 *
 * An uploaded file is **temporary** until something references it. What makes
 * it permanent is `data-entity-uuid` in the saved text: `editor_entity_update()`
 * scans text fields for it and records file usage. An image inserted with only
 * a `src` looks right, survives the save, and is deleted by cron later.
 *
 * JSON:API has no route for creating a file on its own. Every upload route
 * belongs to a field, so a body image is posted through one and then never
 * attached to it. The field is a doorway, not where the picture ends up.
 */

import { uploadHeaders, uploadUrl } from './upload'
import { withoutTrailingSlash } from './url'

const CALLED_OFF = 'The upload was called off.'

/**
 * Send one file and describe what came back.
 *
 * Returns the URL to show and the uuid to record. The URL is absolute. The
 * editor has to display the picture, and a Drupal relative path would resolve
 * against the frontend, which does not serve it. `storedFileUrls` in
 * `files.js` puts the path back before the value is stored, so what Drupal
 * keeps is its own path.
 */
export async function uploadImage(file, options) {
  const { backendUrl, resourceType, field, endpoint, request, hold, signal } =
    options || {}
  const checkWanted = () => {
    if (signal && signal.aborted) throw new Error(CALLED_OFF)
  }

  // What the editor shows when the bytes cannot be sent: the file itself, read
  // in the browser, held with the change instead of refused. Editing works
  // before sign-in and on a static build with no backend.
  const held = async () => {
    const dataUrl = await readAsDataUrl(file)
    checkWanted()
    if (typeof hold === 'function') hold(file, dataUrl)
    return { default: dataUrl, held: true }
  }

  // Nowhere to send it: no field to post to, or no Druxt client to post with.
  if (!field || !request) return held()

  let response
  try {
    response = await request.post(
      uploadUrl(resourceType, field, endpoint),
      file,
      { headers: uploadHeaders(file.name), ...(signal && { signal }) }
    )
  } catch (error) {
    checkWanted()
    // No usable session: the site has no druxt-auth, or nobody is signed in.
    // Hold, the same as having no backend, rather than fail the insertion.
    const status = ((error || {}).response || {}).status
    if (status === 401 || status === 403) return held()
    throw new Error(uploadReason(error))
  }

  checkWanted()

  const data = (response.data || {}).data || {}
  const url =
    ((data.attributes || {}).uri || {}).url || (data.attributes || {}).url || ''
  return { default: absolute(url, backendUrl), uuid: data.id || '' }
}

/** Drupal's own reason for refusing an upload, else the status, else the error. */
function uploadReason(error) {
  const response = (error || {}).response || {}
  const first = (((response.data || {}).errors || [])[0] || {}).detail
  if (first) return first
  if (response.status) return `The image was refused with ${response.status}.`
  return (error || {}).message || 'The image upload failed.'
}

/** A Drupal file URL the built site can actually fetch. */
export function absolute(url, backendUrl) {
  if (!url) return ''
  if (/^https?:\/\//i.test(url)) return url
  return `${withoutTrailingSlash(backendUrl)}${url.startsWith('/') ? '' : '/'}${url}`
}

/**
 * What the editor needs to understand Drupal's images at all.
 *
 * Always loaded, whether or not anything can be uploaded, because this is about
 * reading and writing existing content rather than adding to it. Left out, an
 * author who opens an article loses its `data-entity-uuid` and `data-align`
 * attributes simply by saving, and nothing says so.
 *
 * Captions are not done here. They are a shape difference rather than a missing
 * attribute, and `captions.js` translates them on the way in and out,
 * where it can be tested without an editor. Doing it as a downcast converter
 * meant overriding the one that builds the image's figure, and CKEditor
 * answered `conversion-slot-filter-incomplete`.
 *
 * A class rather than a function, for `afterInit`. The image elements are
 * registered by the image plugins' own `init`, so extending the schema from
 * `init` is a race this loses: CKEditor answers
 * `schema-cannot-extend-missing-item` and the editor never opens. `afterInit`
 * runs once every plugin has registered what it owns, and still before the
 * document's data is loaded, which is the window this needs.
 */
export class DrupalImageCompatibility {
  constructor(editor) {
    this.editor = editor
  }

  afterInit() {
    allowEntityAttributes(this.editor)
  }
}

/**
 * Where the bytes go, which only exists when there is a backend to send to.
 *
 * Separate from the compatibility plugin on purpose: uploading is the optional
 * half, and understanding what is already there is not.
 *
 * `options` may be a function. It is read each time a file is uploaded, so a
 * session established after the editor was created still reaches the request.
 */
export function imageUploadAdapter(options) {
  const current = () => (typeof options === 'function' ? options() : options)
  return class DecoupledImageUpload {
    constructor(editor) {
      this.editor = editor
    }

    init() {
      const { plugins } = this.editor
      // The image plugins bring this one, and a site can leave them all out.
      if (!plugins.has('FileRepository')) return
      plugins.get('FileRepository').createUploadAdapter = (loader) => {
        const controller = new AbortController()
        const { signal } = controller
        // Axios before 0.22 lets the request finish. The upload ends here
        // without waiting for it, and its answer is dropped.
        const calledOff = new Promise((resolve, reject) =>
          signal.addEventListener('abort', () => reject(new Error(CALLED_OFF)))
        )
        calledOff.catch(() => {})
        const send = async () =>
          uploadImage(await loader.file, { ...current(), signal })
        return {
          upload: () => Promise.race([send(), calledOff]),
          // The author took the image out.
          abort: () => controller.abort(),
        }
      }
    }

    afterInit() {
      recordUploadedUuid(this.editor)
    }
  }
}

/**
 * Let the two image elements carry Drupal's attributes, in both directions.
 *
 * Upcast as well as downcast, because an author opening an article that already
 * has images would otherwise strip the attributes off every one of them simply
 * by saving: CKEditor drops what its schema does not know about.
 */
function allowEntityAttributes(editor) {
  // Whichever of the two the loaded image plugins registered. A configuration
  // with only one of them is not this plugin's business to fail over.
  const elements = ['imageBlock', 'imageInline'].filter((name) =>
    editor.model.schema.isRegistered(name)
  )
  if (!elements.length) return

  for (const element of elements) {
    editor.model.schema.extend(element, {
      allowAttributes: ['dataEntityType', 'dataEntityUuid', 'dataAlign'],
    })
  }

  for (const [model, view] of [
    ['dataEntityType', 'data-entity-type'],
    ['dataEntityUuid', 'data-entity-uuid'],
    // What Drupal's `filter_align` reads.
    ['dataAlign', 'data-align'],
  ]) {
    editor.conversion.for('upcast').attributeToAttribute({ view, model })
    editor.conversion.for('downcast').add((dispatcher) =>
      dispatcher.on(`attribute:${model}`, (event, data, api) => {
        if (!api.consumable.consume(data.item, event.name)) return
        const figure = api.mapper.toViewElement(data.item)
        // A linked image is inside the link, not the figure's own child.
        const image =
          figure &&
          [...figure.getChildren()]
            .flatMap((c) => (c.is('element', 'a') ? [...c.getChildren()] : [c]))
            .find((c) => c.is('element', 'img'))
        const target = image || figure
        if (!target) return
        if (data.attributeNewValue === null) {
          api.writer.removeAttribute(view, target)
        } else {
          api.writer.setAttribute(view, data.attributeNewValue, target)
        }
      })
    )
  }
}

/** Stamp the uuid on the image the moment the upload answers with one. */
function recordUploadedUuid(editor) {
  const uploads =
    editor.plugins.has('ImageUploadEditing') &&
    editor.plugins.get('ImageUploadEditing')
  if (!uploads) return
  uploads.on('uploadComplete', (event, { data, imageElement }) => {
    if (!data || !data.uuid) return
    editor.model.change((writer) => {
      writer.setAttribute('dataEntityType', 'file', imageElement)
      writer.setAttribute('dataEntityUuid', data.uuid, imageElement)
    })
  })
}

/**
 * A chosen file as a data URL, which is what an editor with no backend can show.
 */
export function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('That file could not be read.'))
    reader.readAsDataURL(file)
  })
}
