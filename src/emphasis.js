/**
 * Italic text, in the element Drupal stores.
 *
 * CKEditor writes `<i>`. Drupal's `basic_html` allows `<em>` and not `<i>`, so
 * its filter would remove the emphasis when the field is rendered. This is the
 * converter Drupal's own `drupalEmphasis` plugin adds. An `<i>` already in the
 * field becomes `<em>`, as it does in Drupal.
 */
export class DrupalEmphasis {
  constructor(editor) {
    this.editor = editor
  }

  init() {
    this.editor.conversion.for('downcast').attributeToElement({
      model: 'italic',
      view: 'em',
      converterPriority: 'high',
    })
  }
}
