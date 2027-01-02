/**
 * The paired page must load every client bundle through the gated /remote
 * channel; 0.4's shell references them as relative `plugins/??…` and
 * `./assets/…` URLs, which the public origin would otherwise 403.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { patchAppShell } from '../src/http/landing-routes.ts'

test('the paired shell loads its plugins and app bundles through the gated channel', () => {
  const html = '<html><head><link rel="preload" as="script" href="plugins/??a"><script src="plugins/??@deepseek-ai/dsh-client-modules/client.js&amp;rev=1"></script><script>globalThis["__DSH_BOOT__"]={"entries":[{"url":"plugins/??b"},{"url":"plugins/??c"}]}</script><script type="module" crossorigin src="./assets/index-abc.js"></script><link rel="stylesheet" crossorigin href="./assets/index-abc.css"></head><body></body></html>'
  const patched = patchAppShell(html, 'device-1')
  assert.match(patched, /href="remote\/plugins\/\?\?a"/)
  assert.match(patched, /src="remote\/plugins\/\?\?@deepseek-ai\/dsh-client-modules\/client\.js&amp;rev=1"/)
  assert.match(patched, /"url":"remote\/plugins\/\?\?b"/)
  assert.match(patched, /"url":"remote\/plugins\/\?\?c"/)
  assert.match(patched, /src="remote\/assets\/index-abc\.js"/)
  assert.match(patched, /href="remote\/assets\/index-abc\.css"/)
  assert.doesNotMatch(patched, /(?:href|src)="plugins\//)
  assert.doesNotMatch(patched, /"url":"plugins\//)
  assert.doesNotMatch(patched, /(?:href|src)="\.\/assets\//)
  assert.match(patched, /sessionStorage\.setItem/)
  assert.match(patched, /history\.replaceState/)
})
