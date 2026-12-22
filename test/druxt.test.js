/** @jest-environment node */
import { createServer } from 'http'
import Vue from 'vue'
import Vuex from 'vuex'
import { DruxtClient, DruxtStore } from 'druxt'

import { filtersFor } from '../src/formats'
import { createCkeditor } from '../src/plugin'
import { configuredToolbar } from '../src/toolbar'

// The other tests use a stand-in for Druxt. These read through the installed
// release, so they fail on one the module doesn't work with.
describe('the installed Druxt', () => {
  let server
  let baseUrl
  let store
  let $druxt

  beforeAll(async () => {
    server = createServer((req, res) => {
      const { pathname } = new URL(req.url, 'http://localhost')
      const link = (path) => ({ href: `${baseUrl}/jsonapi/${path}` })
      const body = {
        '/jsonapi': {
          data: [],
          links: {
            'editor--editor': link('editor/editor'),
            'filter_format--filter_format': link('filter_format/filter_format'),
          },
        },
        '/jsonapi/editor/editor': {
          data: [
            {
              type: 'editor--editor',
              id: 'e',
              attributes: {
                drupal_internal__format: 'basic_html',
                settings: { toolbar: { items: ['bold', 'italic'] } },
              },
            },
          ],
        },
        '/jsonapi/filter_format/filter_format': {
          data: [
            {
              type: 'filter_format--filter_format',
              id: 'f',
              attributes: {
                drupal_internal__format: 'basic_html',
                filters: { filter_html: { status: true } },
              },
            },
          ],
        },
      }[pathname]
      res.writeHead(body ? 200 : 404, {
        'Content-Type': 'application/vnd.api+json',
      })
      res.end(JSON.stringify(body || { errors: [] }))
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    baseUrl = `http://127.0.0.1:${server.address().port}`

    Vue.use(Vuex)
    store = new Vuex.Store({})
    // As Druxt's own plugin does it.
    $druxt = new DruxtClient(baseUrl, { baseUrl })
    store.$druxt = $druxt
    DruxtStore({ store })
  })

  afterAll(() => new Promise((resolve) => server.close(resolve)))

  test('its store reads the toolbar of a format', async () => {
    expect(await configuredToolbar(store, 'basic_html')).toEqual([
      'bold',
      'italic',
    ])
  })

  test('its store reads the filters of a format', async () => {
    expect(await filtersFor(store, 'basic_html')).toEqual(['filter_html'])
  })

  test('its client has the base URL and the axios the editor uses', async () => {
    const plugin = createCkeditor(
      { files: { from: '/sites/default/files', to: null } },
      { app: { $druxt } }
    )
    expect(plugin.backendUrl()).toBe(baseUrl)

    const { status } = await $druxt.axios.get('/jsonapi')
    expect(status).toBe(200)
  })
})
