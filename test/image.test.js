import assert from 'assert/strict'

import {
  DrupalImageCompatibility,
  absolute,
  imageUploadAdapter,
  readAsDataUrl,
  uploadImage,
} from '../src/image'

const originalFileReader = globalThis.FileReader

afterEach(() => {
  globalThis.FileReader = originalFileReader
})

/** A FileReader that answers with a fixed result, or fails. */
function fakeReader({
  result = 'data:image/png;base64,AAAA',
  fail = false,
} = {}) {
  return class {
    readAsDataURL() {
      queueMicrotask(() =>
        fail ? this.onerror() : ((this.result = result), this.onload())
      )
    }
  }
}

/**
 * Enough of a CKEditor editor for the two plugins.
 *
 * Records schema extensions, conversion handlers and attribute writes, so a
 * test can call the handlers the way CKEditor would.
 */
function fakeEditor({
  registered = ['imageBlock', 'imageInline'],
  uploads = true,
  files = true,
} = {}) {
  const extended = []
  const upcasts = []
  const downcasts = {}
  const written = []
  const listeners = {}
  let adapterFactory = null
  const editor = {
    model: {
      schema: {
        isRegistered: (name) => registered.includes(name),
        extend: (name, options) => extended.push([name, options]),
      },
      change: (fn) =>
        fn({
          setAttribute: (key, value, element) =>
            written.push([key, value, element]),
        }),
    },
    conversion: {
      for: (direction) => ({
        attributeToAttribute: (pair) => upcasts.push([direction, pair]),
        add: (fn) => fn({ on: (name, handler) => (downcasts[name] = handler) }),
      }),
    },
    plugins: {
      has: (name) =>
        (uploads && name === 'ImageUploadEditing') ||
        (files && name === 'FileRepository'),
      get: (name) => {
        if (name === 'FileRepository') {
          return {
            set createUploadAdapter(fn) {
              adapterFactory = fn
            },
          }
        }
        return { on: (name, handler) => (listeners[name] = handler) }
      },
    },
  }
  return {
    editor,
    extended,
    upcasts,
    downcasts,
    written,
    listeners,
    adapter: () => adapterFactory,
  }
}

/** The downcast API, with a figure holding an img, a linked img, or neither. */
function downcastApi({ consumed = true, figure = 'img' } = {}) {
  const calls = []
  const img = { is: (type, name) => type === 'element' && name === 'img' }
  const other = { is: () => false }
  const link = {
    is: (type, name) => type === 'element' && name === 'a',
    getChildren: () => [img],
  }
  const children = { img: [other, img], link: [link, other] }[figure] || [other]
  const figureElement = figure === null ? null : { getChildren: () => children }
  const api = {
    consumable: { consume: () => consumed },
    mapper: { toViewElement: () => figureElement },
    writer: {
      setAttribute: (key, value, target) =>
        calls.push(['set', key, value, target]),
      removeAttribute: (key, target) => calls.push(['remove', key, target]),
    },
  }
  return { api, calls, img, figureElement }
}

test('an image with nowhere to go is held as a data URL', async () => {
  globalThis.FileReader = fakeReader()
  const held = []
  const file = { name: 'a.png', type: 'image/png' }
  const result = await uploadImage(file, {
    hold: (f, dataUrl) => held.push([f, dataUrl]),
  })
  assert.deepEqual(result, {
    default: 'data:image/png;base64,AAAA',
    held: true,
  })
  assert.deepEqual(held, [[file, 'data:image/png;base64,AAAA']])
})

test('no field is held too, and hold is optional', async () => {
  globalThis.FileReader = fakeReader()
  const result = await uploadImage(
    { name: 'a.png' },
    { backendUrl: 'https://b.test' }
  )
  assert.equal(result.held, true)
})

test('an upload with no usable session holds the image', async () => {
  globalThis.FileReader = fakeReader()
  const held = []
  const request = {
    post: async () => {
      const error = new Error('Unauthorized')
      error.response = { status: 401 }
      throw error
    },
  }
  const result = await uploadImage(
    { name: 'a.png' },
    {
      backendUrl: 'https://b.test',
      field: 'f',
      request,
      hold: (f, dataUrl) => held.push([f, dataUrl]),
    }
  )
  assert.equal(result.held, true)
  assert.equal(held.length, 1)
})

test('a file the browser cannot read is an error', async () => {
  globalThis.FileReader = fakeReader({ fail: true })
  await assert.rejects(readAsDataUrl({}), /could not be read/)
})

test('the bytes go to the field and the answer is absolute', async () => {
  const requests = []
  const request = {
    post: async (url, body, config) => {
      requests.push([url, body, config])
      return {
        data: {
          data: {
            id: 'uuid-1',
            attributes: { uri: { url: '/sites/default/files/a.png' } },
          },
        },
      }
    },
  }
  const file = { name: 'a.png' }
  const result = await uploadImage(file, {
    backendUrl: 'https://b.test/',
    resourceType: 'node--article',
    field: 'field_image',
    request,
  })
  assert.deepEqual(result, {
    default: 'https://b.test/sites/default/files/a.png',
    uuid: 'uuid-1',
  })
  // Relative path: the client's axios resolves it against its own backend.
  assert.equal(requests[0][0], '/jsonapi/node/article/field_image')
  assert.equal(requests[0][1], file)
  assert.equal(
    requests[0][2].headers['Content-Disposition'],
    'file; filename="a.png"'
  )
  assert.equal(requests[0][2].headers.Authorization, undefined)
})

test('a flat url attribute and a missing id are tolerated', async () => {
  const request = {
    post: async () => ({
      data: { data: { attributes: { url: 'https://cdn.test/a.png' } } },
    }),
  }
  const result = await uploadImage(
    { name: 'a.png' },
    { backendUrl: 'https://b.test', field: 'f', request }
  )
  assert.deepEqual(result, { default: 'https://cdn.test/a.png', uuid: '' })
  const empty = { post: async () => ({ data: null }) }
  assert.deepEqual(
    await uploadImage(
      { name: 'a.png' },
      { backendUrl: 'https://b.test', field: 'f', request: empty }
    ),
    { default: '', uuid: '' }
  )
})

test("a refused upload carries Drupal's reason", async () => {
  const request = {
    post: async () => {
      const error = new Error('Request failed')
      error.response = {
        status: 415,
        data: { errors: [{ detail: 'Not that kind of file.' }] },
      }
      throw error
    },
  }
  await assert.rejects(
    uploadImage(
      { name: 'a.png' },
      { backendUrl: 'https://b.test', field: 'f', request }
    ),
    /Not that kind of file/
  )
})

test('a refusal with no body carries the status', async () => {
  const request = {
    post: async () => {
      const error = new Error('Request failed')
      error.response = { status: 500 }
      throw error
    },
  }
  await assert.rejects(
    uploadImage(
      { name: 'a.png' },
      { backendUrl: 'https://b.test', field: 'f', request }
    ),
    /refused with 500/
  )
})

test('called with no options at all is held', async () => {
  globalThis.FileReader = fakeReader()
  const result = await uploadImage({ name: 'a.png' })
  assert.equal(result.held, true)
})

test('an upload error with no response surfaces its message', async () => {
  const request = {
    post: async () => {
      throw new Error('Network down')
    },
  }
  await assert.rejects(
    uploadImage(
      { name: 'a.png' },
      { backendUrl: 'https://b.test', field: 'f', request }
    ),
    /Network down/
  )
})

test('an upload that throws nothing useful still fails cleanly', async () => {
  const request = {
    post: async () => {
      throw undefined
    },
  }
  await assert.rejects(
    uploadImage(
      { name: 'a.png' },
      { backendUrl: 'https://b.test', field: 'f', request }
    ),
    /The image upload failed/
  )
})

test('a Drupal file URL is made absolute against the backend', () => {
  assert.equal(
    absolute('/sites/default/files/a.png', 'https://b.test/'),
    'https://b.test/sites/default/files/a.png'
  )
  assert.equal(
    absolute('sites/default/files/a.png', 'https://b.test'),
    'https://b.test/sites/default/files/a.png'
  )
  assert.equal(
    absolute('https://cdn.test/a.png', 'https://b.test'),
    'https://cdn.test/a.png'
  )
  assert.equal(absolute('', 'https://b.test'), '')
})

test('the compatibility plugin lets both image elements carry entity attributes', () => {
  const { editor, extended, upcasts, downcasts } = fakeEditor()
  new DrupalImageCompatibility(editor).afterInit()
  assert.deepEqual(
    extended.map(([name]) => name),
    ['imageBlock', 'imageInline']
  )
  assert.deepEqual(extended[0][1], {
    allowAttributes: ['dataEntityType', 'dataEntityUuid', 'dataAlign'],
  })
  assert.deepEqual(upcasts, [
    ['upcast', { view: 'data-entity-type', model: 'dataEntityType' }],
    ['upcast', { view: 'data-entity-uuid', model: 'dataEntityUuid' }],
    ['upcast', { view: 'data-align', model: 'dataAlign' }],
  ])
  assert.deepEqual(Object.keys(downcasts), [
    'attribute:dataEntityType',
    'attribute:dataEntityUuid',
    'attribute:dataAlign',
  ])
})

test('with no image element registered nothing is extended', () => {
  const { editor, extended, upcasts } = fakeEditor({ registered: [] })
  new DrupalImageCompatibility(editor).afterInit()
  assert.deepEqual(extended, [])
  assert.deepEqual(upcasts, [])
})

test('the downcast writes the attribute onto the img inside the figure', () => {
  const { editor, downcasts } = fakeEditor()
  new DrupalImageCompatibility(editor).afterInit()
  const handler = downcasts['attribute:dataEntityUuid']
  const { api, calls, img } = downcastApi()
  handler(
    { name: 'attribute:dataEntityUuid' },
    { item: {}, attributeNewValue: 'u-1' },
    api
  )
  assert.deepEqual(calls, [['set', 'data-entity-uuid', 'u-1', img]])
})

test('the downcast removes the attribute when the value is gone', () => {
  const { editor, downcasts } = fakeEditor()
  new DrupalImageCompatibility(editor).afterInit()
  const handler = downcasts['attribute:dataEntityType']
  const { api, calls, figureElement } = downcastApi({ figure: 'none' })
  handler(
    { name: 'attribute:dataEntityType' },
    { item: {}, attributeNewValue: null },
    api
  )
  assert.deepEqual(calls, [['remove', 'data-entity-type', figureElement]])
})

test('the downcast does nothing it cannot consume or map', () => {
  const { editor, downcasts } = fakeEditor()
  new DrupalImageCompatibility(editor).afterInit()
  const handler = downcasts['attribute:dataEntityType']
  const unconsumed = downcastApi({ consumed: false })
  handler(
    { name: 'attribute:dataEntityType' },
    { item: {}, attributeNewValue: 'file' },
    unconsumed.api
  )
  assert.deepEqual(unconsumed.calls, [])
  const unmapped = downcastApi({ figure: null })
  handler(
    { name: 'attribute:dataEntityType' },
    { item: {}, attributeNewValue: 'file' },
    unmapped.api
  )
  assert.deepEqual(unmapped.calls, [])
})

test('the upload adapter hands the file to uploadImage with the options', async () => {
  globalThis.FileReader = fakeReader()
  const { editor, adapter } = fakeEditor()
  const Plugin = imageUploadAdapter({})
  const plugin = new Plugin(editor)
  plugin.init()
  const instance = adapter()({ file: Promise.resolve({ name: 'a.png' }) })
  const result = await instance.upload()
  assert.equal(result.held, true)
  assert.equal(instance.abort(), undefined)
})

test('an upload the author called off is not held, and does not finish', async () => {
  globalThis.FileReader = fakeReader()
  const { editor, adapter } = fakeEditor()
  const held = []
  let refuse
  let sent
  const Plugin = imageUploadAdapter({
    field: 'field_image',
    hold: (...args) => held.push(args),
    request: {
      post: (url, body, config) => {
        sent = config
        return new Promise((resolve, reject) => (refuse = reject))
      },
    },
  })
  new Plugin(editor).init()
  const instance = adapter()({ file: Promise.resolve({ name: 'a.png' }) })
  const upload = instance.upload()
  await Promise.resolve()
  await Promise.resolve()
  instance.abort()
  assert.equal(sent.signal.aborted, true)
  // Before the request has settled, as an old axios doesn't stop it.
  await assert.rejects(upload, /called off/)
  refuse({ response: { status: 401 } })
  await new Promise((resolve) => setTimeout(resolve))
  assert.deepEqual(held, [])
})

test('an editor with no file plugin has no upload adapter to set', () => {
  const { editor, adapter } = fakeEditor({ files: false })
  const Plugin = imageUploadAdapter({})
  new Plugin(editor).init()
  assert.equal(adapter(), null)
})

test('the upload adapter reads a function for its options at upload time', async () => {
  globalThis.FileReader = fakeReader()
  const { editor, adapter } = fakeEditor()
  let options = {}
  const Plugin = imageUploadAdapter(() => options)
  new Plugin(editor).init()
  const first = await adapter()({
    file: Promise.resolve({ name: 'a.png' }),
  }).upload()
  assert.equal(first.held, true)
  const sent = []
  options = {
    backendUrl: 'https://b.test',
    resourceType: 'node--article',
    field: 'field_image',
    request: {
      post: async (url) => {
        sent.push({ url })
        return {
          data: { data: { id: 'u-1', attributes: { uri: { url: '/x.png' } } } },
        }
      },
    },
  }
  const second = await adapter()({
    file: Promise.resolve({ name: 'b.png' }),
  }).upload()
  assert.equal(sent.length, 1)
  assert.notEqual(second.held, true)
})

test('a finished upload stamps the uuid on the image', () => {
  const { editor, written, listeners } = fakeEditor()
  new (imageUploadAdapter({}))(editor).afterInit()
  const imageElement = {}
  listeners.uploadComplete({}, { data: { uuid: 'u-2' }, imageElement })
  assert.deepEqual(written, [
    ['dataEntityType', 'file', imageElement],
    ['dataEntityUuid', 'u-2', imageElement],
  ])
  listeners.uploadComplete({}, { data: { held: true }, imageElement })
  listeners.uploadComplete({}, { data: null, imageElement })
  assert.equal(written.length, 2)
})

test('an editor without image uploads has nothing to listen to', () => {
  const { editor, listeners } = fakeEditor({ uploads: false })
  new (imageUploadAdapter({}))(editor).afterInit()
  assert.deepEqual(listeners, {})
})

test('the attributes go on the img when a link wraps it', () => {
  const { editor, downcasts } = fakeEditor()
  new DrupalImageCompatibility(editor).afterInit()
  const { api, calls, img } = downcastApi({ figure: 'link' })
  downcasts['attribute:dataEntityUuid'](
    { name: 'attribute:dataEntityUuid' },
    { item: {}, attributeNewValue: 'uuid-1' },
    api
  )
  assert.deepEqual(calls, [['set', 'data-entity-uuid', 'uuid-1', img]])
})
