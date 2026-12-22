import assert from 'assert/strict'

import {
  captionsAreAttributes,
  decodeAttribute,
  encodeAttribute,
  fromEditorCaptions,
  toEditorCaptions,
} from '../src/captions'

test('an ampersand is decoded once, not twice', () => {
  assert.equal(decodeAttribute('a &amp;lt;b&amp;gt; c'), 'a &lt;b&gt; c')
})

test('a stored caption survives repeated trips through the editor unchanged', () => {
  // Not merely readable afterwards: identical. The field compares what comes
  // out of the editor with what went in to decide whether anything changed, so
  // a value that never comes back the same is a value that reports an edit
  // nobody made, and re-encodes itself a little more each time.
  const stored =
    '<p>text</p>\n<img src="/sites/default/files/a.png" alt="x" ' +
    'data-entity-type="file" data-entity-uuid="u" data-caption="Drupal\'s layout &amp; more.">'
  let value = stored
  for (let i = 0; i < 3; i += 1)
    value = fromEditorCaptions(toEditorCaptions(value))
  assert.equal(value, stored)
})

test('encodeAttribute is the inverse of decodeAttribute', () => {
  const text = 'Drupal\'s <em>rules</em> & "quotes"'
  assert.equal(decodeAttribute(encodeAttribute(text)), text)
})

test('an apostrophe written as a hex reference decodes like a decimal one', () => {
  // Both forms appear in the wild. Handling only `&#39;` meant `&#x27;` kept
  // its ampersand re-encoded on every save.
  assert.equal(decodeAttribute('Drupal&#x27;s'), "Drupal's")
  assert.equal(decodeAttribute('Drupal&#39;s'), "Drupal's")
})

test('a figure with no caption is left as the editor wrote it', () => {
  const figure = '<figure class="image"><img src="/a.png"></figure>'
  assert.equal(fromEditorCaptions(figure), figure)
})

test('a caption with nothing in it is not stored', () => {
  // CKEditor fills an empty caption with a space. Stored, Drupal renders it.
  const figure = (caption) =>
    `<figure class="image"><a href="/x"><img src="/a.png"></a>${caption}</figure>`
  for (const text of ['', '&nbsp;', ' \u00a0'])
    assert.equal(
      fromEditorCaptions(figure(`<figcaption>${text}</figcaption>`)),
      figure('')
    )
  assert.match(
    fromEditorCaptions(figure('<figcaption>a&nbsp;b</figcaption>')),
    /data-caption="a&amp;nbsp;b"/
  )
})

test('a caption attribute is found in any case', () => {
  assert.equal(
    toEditorCaptions('<IMG SRC="/a.png" DATA-CAPTION="Hi">'),
    '<figure class="image"><IMG SRC="/a.png"><figcaption>Hi</figcaption></figure>'
  )
})

test('markup a caption leaves open ends with the caption', () => {
  const editor = (caption) =>
    toEditorCaptions(
      `<img src="/a.png" data-caption="${encodeAttribute(caption)}"><p>after</p>`
    )
  const expected = (caption) =>
    `<figure class="image"><img src="/a.png"><figcaption>${caption}</figcaption></figure><p>after</p>`
  assert.equal(editor('a <!-- b'), expected('a <!-- b-->'))
  assert.equal(editor('a <b'), expected('a '))
  assert.equal(editor('a <em>b'), expected('a <em>b</em>'))
  assert.equal(editor('a </figcaption>b'), expected('a b'))
})

test('captions are attributes only where Drupal will build the figure back', () => {
  const filters = {
    full_html: ['editor_file_reference', 'filter_caption', 'filter_align'],
    plain_html: ['filter_autop', 'filter_url'],
  }
  assert.equal(captionsAreAttributes(filters, 'full_html'), true)
  assert.equal(captionsAreAttributes(filters, 'plain_html'), false)
})

test('a format nobody could look up is assumed to run the filter', () => {
  // Every format shipping with Drupal that permits images runs it, and the
  // other default would quietly change how existing content is stored the
  // first time a lookup failed.
  assert.equal(captionsAreAttributes({}, 'unknown'), true)
  assert.equal(captionsAreAttributes(null, 'unknown'), true)
})

test('a self-closing image keeps neither the slash nor the space before it', () => {
  // CKEditor writes `<img ... />` in some configurations, and Drupal's own
  // filter writes `<img ...>`. A caption added to the first shape has to
  // produce the second, or the value never matches what was stored and the
  // field reports an edit nobody made.
  assert.equal(
    fromEditorCaptions(
      '<figure class="image"><img src="/a.png" /><figcaption>Hi</figcaption></figure>'
    ),
    '<img src="/a.png" data-caption="Hi">'
  )
})

test('whitespace before the closing bracket is not kept', () => {
  assert.equal(
    fromEditorCaptions(
      '<figure class="image"><img src="/a.png"   ><figcaption>Hi</figcaption></figure>'
    ),
    '<img src="/a.png" data-caption="Hi">'
  )
})

test('a caption attribute separated by more than one space is removed with them', () => {
  assert.equal(
    toEditorCaptions('<img src="/a.png"   data-caption="Hi">'),
    '<figure class="image"><img src="/a.png"><figcaption>Hi</figcaption></figure>'
  )
})

test('a bracket inside another attribute does not hide the caption', () => {
  const stored = '<img alt="a > b" src="/a.png" data-caption="Hi">'
  const editor =
    '<figure class="image"><img alt="a > b" src="/a.png"><figcaption>Hi</figcaption></figure>'
  assert.equal(toEditorCaptions(stored), editor)
  assert.equal(fromEditorCaptions(editor), stored)
})

test('a reference is decoded once, whatever it decodes to', () => {
  assert.equal(
    decodeAttribute('&#38;lt;em&#38;gt;word&#38;lt;/em&#38;gt;'),
    '&lt;em&gt;word&lt;/em&gt;'
  )
  // Not a character: String.fromCodePoint would throw on it.
  assert.equal(decodeAttribute('&#9999999999;'), '&#9999999999;')
})

test('a linked image keeps its link around the image, not in the caption', () => {
  // The order CKEditor reads and writes: the link sits inside the figure.
  const stored = '<a href="/x"><img src="/a.png" data-caption="Hi"></a>'
  const editor =
    '<figure class="image"><a href="/x"><img src="/a.png"></a><figcaption>Hi</figcaption></figure>'
  assert.equal(toEditorCaptions(stored), editor)
  assert.equal(fromEditorCaptions(editor), stored)
})

test('a link around more than the image is left where it is', () => {
  assert.equal(
    toEditorCaptions('<a href="/x">See <img data-caption="Hi"></a>'),
    '<a href="/x">See <figure class="image"><img><figcaption>Hi</figcaption></figure></a>'
  )
})

test("a captioned image's style and size survive the attribute", () => {
  // Drupal's filter_caption moves the image's class to the figure it builds,
  // so the class on the image is where a figure's class is stored.
  const stored =
    '<img src="/a.png" class="image-style-side image_resized" style="width:50%;" data-caption="Hi">'
  const editor =
    '<figure class="image image-style-side image_resized" style="width:50%;"><img src="/a.png"><figcaption>Hi</figcaption></figure>'
  assert.equal(toEditorCaptions(stored), editor)
  assert.equal(fromEditorCaptions(editor), stored)
})

test("the image's own style is kept beside the figure's", () => {
  assert.equal(
    fromEditorCaptions(
      '<figure class="image image_resized" style="width:50%;"><img style="aspect-ratio:2/1;" src="/a.png"><figcaption>Hi</figcaption></figure>'
    ),
    '<img src="/a.png" class="image_resized" style="width:50%;aspect-ratio:2/1;" data-caption="Hi">'
  )
})

test('a figure the editor did not build is left alone', () => {
  for (const html of [
    '<figure class="table"><table></table><figcaption>T</figcaption></figure>',
    '<figure class="image"><p>x</p><figcaption>T</figcaption></figure>',
    '<figure class="image"><img> text <figcaption>T</figcaption></figure>',
    '<figure class="image"><a href="/x"><img><figcaption>T</figcaption></figure>',
    '<figure class="image"><img><figcaption>T</figure>',
    '<figure><img><figcaption>T</figcaption></figure>',
    '<figure class="image"><img></figure><figcaption>T',
  ])
    assert.equal(fromEditorCaptions(html), html)
})

test('a quote inside a class or a style does not end the attribute', () => {
  const stored = `<img src="a.png" class='x" onload="y' style='font-family:"A B"' data-caption="c">`
  const editor = toEditorCaptions(stored)
  assert.equal(
    editor,
    '<figure class="image x&quot; onload=&quot;y" style="font-family:&quot;A B&quot;"><img src="a.png"><figcaption>c</figcaption></figure>'
  )
  assert.equal(
    fromEditorCaptions(editor),
    '<img src="a.png" class="x&quot; onload=&quot;y" style="font-family:&quot;A B&quot;" data-caption="c">'
  )
})
