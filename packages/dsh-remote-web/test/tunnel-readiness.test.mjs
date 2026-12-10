/**
 * How a tunnel setting turns into a decision, on both sides of the wire: the
 * settings card judges a `named` tunnel complete before saving, and the host
 * plans exactly one provider from what it saved. The token is stored redacted —
 * the form can never display it — so "a token exists" has to arrive from the
 * host instead of an empty input.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { namedTunnelProblem } from '../src/client/settings/tunnel-readiness.ts'
import { planOf, providerOf } from '../src/ingress/providers/index.ts'

test('a complete named tunnel has nothing to report', () => {
  assert.equal(namedTunnelProblem({
    tunnel: 'named',
    host: 'https://dsh.example.com',
    tokenDraft: 'eyJfYWtlIjoxfQ',
    tokenStored: false,
  }), undefined)
})

test('a stored token keeps the decision complete when the field is empty', () => {
  // The reported bug: the form cannot read the secret back, so an empty field
  // next to a stored token used to render "token missing" and block the save.
  assert.equal(namedTunnelProblem({
    tunnel: 'named',
    host: 'https://dsh.example.com',
    tokenDraft: '',
    tokenStored: true,
  }), undefined)
})

test('a missing host is named before a missing token', () => {
  assert.equal(namedTunnelProblem({
    tunnel: 'named',
    host: '',
    tokenDraft: '',
    tokenStored: false,
  }), 'settings.tunnelHostMissing')
})

test('a host that is not an http(s) URL is refused', () => {
  assert.equal(namedTunnelProblem({
    tunnel: 'named',
    host: 'dsh.example.com',
    tokenDraft: 'secret',
    tokenStored: false,
  }), 'settings.tunnelHostInvalid')
  assert.equal(namedTunnelProblem({
    tunnel: 'named',
    host: 'ftp://dsh.example.com',
    tokenDraft: 'secret',
    tokenStored: false,
  }), 'settings.tunnelHostInvalid')
})

test('a named tunnel with neither a draft nor a stored token reports the token', () => {
  assert.equal(namedTunnelProblem({
    tunnel: 'named',
    host: 'https://dsh.example.com',
    tokenDraft: '   ',
    tokenStored: false,
  }), 'settings.tunnelTokenMissing')
})

test('the other modes never report a problem', () => {
  for (const tunnel of ['off', 'quick', '']) {
    assert.equal(namedTunnelProblem({
      tunnel,
      host: '',
      tokenDraft: '',
      tokenStored: false,
    }), undefined, tunnel)
  }
})

test('a settings value plans exactly one provider, and a refused named tunnel names its missing input', () => {
  assert.deepEqual(planOf({ tunnel: 'off' }, 3080), { mode: 'off' })
  assert.deepEqual(planOf({}, 3080), { mode: 'off' })
  assert.deepEqual(planOf({ tunnel: 'quick' }, 3080), {
    mode: 'quick',
    targetUrl: 'http://127.0.0.1:3080',
    settings: {},
  })
  assert.deepEqual(
    planOf({ tunnel: 'named', tunnelHost: 'https://dsh.example.com', tunnelToken: 'tok' }, 3080),
    {
      mode: 'named',
      targetUrl: 'http://127.0.0.1:3080',
      settings: { publicUrl: 'https://dsh.example.com', token: 'tok' },
    },
  )
  assert.deepEqual(planOf({ tunnel: 'named', tunnelHost: 'ftp://x', tunnelToken: 'tok' }, 3080), {
    mode: 'off',
    problem: 'host-invalid',
  })
  assert.deepEqual(planOf({ tunnel: 'unheard-of' }, 3080), { mode: 'off' })
})

test('a provider publishes a pre-launch host only when its address is fixed', () => {
  // The panel paints the QR base before the process runs only for a provider
  // that already knows its hostname.
  assert.equal(providerOf('named').publicUrlOf?.({ publicUrl: 'https://dsh.example.com' }), 'https://dsh.example.com')
  assert.equal(providerOf('quick').publicUrlOf, undefined)
})
