import assert from 'assert/strict'

import { DrupalEmphasis } from '../src/emphasis'

test('italic text is written as <em>, ahead of the <i> CKEditor writes', () => {
  const converters = []
  new DrupalEmphasis({
    conversion: {
      for: (direction) => ({
        attributeToElement: (options) => converters.push([direction, options]),
      }),
    },
  }).init()
  assert.deepEqual(converters, [
    ['downcast', { model: 'italic', view: 'em', converterPriority: 'high' }],
  ])
})
