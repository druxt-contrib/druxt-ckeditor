import assert from 'assert/strict'

import { attribute, findTags, mapTags } from '../src/markup'

const texts = (html) => findTags(html).map((tag) => tag.text)

test('a bracket inside a quoted attribute does not end the tag', () => {
  assert.deepEqual(texts('<img alt="a > b" src=\'c>d\'><br/>'), [
    '<img alt="a > b" src=\'c>d\'>',
    '<br/>',
  ])
})

test('names are lower case, and closing tags are told apart', () => {
  assert.deepEqual(
    findTags('<P>x</P>').map(({ name, close }) => [name, close]),
    [
      ['p', false],
      ['p', true],
    ]
  )
})

test('text, comments and an unfinished tag are not tags', () => {
  assert.deepEqual(texts('1 < 2 <!-- <img> --> <b>'), ['<b>'])
  assert.deepEqual(texts('<b><!-- <img>'), ['<b>'])
  assert.deepEqual(texts('<b><img alt="'), ['<b>'])
})

test('a quote that does not follow an equals sign is not a delimiter', () => {
  assert.deepEqual(texts("<a title=it's>x</a>"), ["<a title=it's>", '</a>'])
})

test('mapTags changes the tags and leaves the text', () => {
  assert.equal(
    mapTags('b <b>b</b>', (tag) => tag.replace('b', 'i')),
    'b <i>b</i>'
  )
})

test('an attribute is read by name, not found inside another value', () => {
  const tag = '<img alt="x class=\'no\'" data-class="no" class="yes">'
  const found = attribute(tag, 'class')
  assert.equal(found.value, 'yes')
  assert.equal(tag.slice(found.start, found.end), 'class="yes"')
  assert.equal(attribute('<img alt>', 'alt').value, '')
  assert.equal(attribute('<img src=/a.png>', 'src').value, '/a.png')
  assert.equal(attribute('<img>', 'src'), null)
})
