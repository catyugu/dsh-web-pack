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
import {
  backendStateOf,
  createTailscaleProvider,
  dnsNameOf,
  tailscaleBinaryPath,
} from '../src/ingress/providers/tailscale.ts'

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
  assert.deepEqual(planOf({ tunnel: 'off' }, 3080, '127.0.0.1'), { mode: 'off' })
  assert.deepEqual(planOf({}, 3080, '127.0.0.1'), { mode: 'off' })
  assert.deepEqual(planOf({ tunnel: 'quick' }, 3080, '127.0.0.1'), {
    mode: 'quick',
    targetUrl: 'http://127.0.0.1:3080',
    settings: {},
  })
  assert.deepEqual(
    planOf({ tunnel: 'named', tunnelHost: 'https://dsh.example.com', tunnelToken: 'tok' }, 3080, '127.0.0.1'),
    {
      mode: 'named',
      targetUrl: 'http://127.0.0.1:3080',
      settings: { publicUrl: 'https://dsh.example.com', token: 'tok' },
    },
  )
  assert.deepEqual(planOf({ tunnel: 'named', tunnelHost: 'ftp://x', tunnelToken: 'tok' }, 3080, '127.0.0.1'), {
    mode: 'off',
    problem: 'host-invalid',
  })
  assert.deepEqual(planOf({ tunnel: 'unheard-of' }, 3080, '127.0.0.1'), { mode: 'off' })
  assert.deepEqual(planOf({ tunnel: 'quick' }, 3080, '192.168.1.5'), {
    mode: 'quick',
    targetUrl: 'http://192.168.1.5:3080',
    settings: {},
  })
})

test('a provider publishes a pre-launch host only when its address is fixed', () => {
  // The panel paints the QR base before the process runs only for a provider
  // that already knows its hostname.
  assert.equal(providerOf('named').publicUrlOf?.({ publicUrl: 'https://dsh.example.com' }), 'https://dsh.example.com')
  assert.equal(providerOf('quick').publicUrlOf, undefined)
  assert.equal(providerOf('tailscale').publicUrlOf, undefined)
})

test('a tailscale plan asks for nothing and runs the backend as-is', () => {
  assert.deepEqual(planOf({ tunnel: 'tailscale' }, 3080, '127.0.0.1'), {
    mode: 'tailscale',
    targetUrl: 'http://127.0.0.1:3080',
    settings: {},
  })
})

/** One tailscale CLI answering by argv, so no real daemon is involved. */
function fakeTailscale(answers) {
  return async (_binary, args) => {
    const key = args.join(' ')
    const answer = answers[key]
    if (answer === undefined) throw new Error(`unexpected tailscale call: ${key}`)
    if (answer instanceof Error) throw answer
    return answer
  }
}

const RUNNING = JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'laptop.tail1.ts.net.' } })

/** Wait for one handle event, or fail after a timeout. */
function once(handle, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), 5_000)
    handle.once(event, (...args) => { clearTimeout(timer); resolve(args) })
  })
}

test('the tailscale binary resolves per platform, and the override wins', () => {
  assert.equal(tailscaleBinaryPath({}, 'win32'), 'C:\\Program Files\\Tailscale\\tailscale.exe')
  assert.equal(tailscaleBinaryPath({}, 'darwin'), '/Applications/Tailscale.app/Contents/MacOS/Tailscale')
  assert.equal(tailscaleBinaryPath({}, 'linux'), '/usr/bin/tailscale')
  assert.equal(tailscaleBinaryPath({ DSH_REMOTE_TAILSCALE_BIN: '/opt/ts' }, 'linux'), '/opt/ts')
})

test('tailscale status is read as a backend state and a node name', () => {
  assert.equal(backendStateOf(RUNNING), 'Running')
  assert.equal(dnsNameOf(RUNNING), 'laptop.tail1.ts.net')
  assert.equal(backendStateOf('not json'), undefined)
  assert.equal(dnsNameOf('{}'), undefined)
})

test('a logged-out node is refused before any funnel is enabled', async () => {
  const provider = createTailscaleProvider({
    binary: 'tailscale',
    run: fakeTailscale({
      'status --json': { code: 0, stdout: JSON.stringify({ BackendState: 'NeedsLogin' }), stderr: '' },
    }),
  })
  await assert.rejects(provider.readiness(), /not logged in/)
})

test('a missing binary is reported as not installed', async () => {
  const provider = createTailscaleProvider({ binary: '/nowhere/tailscale' })
  await assert.rejects(provider.readiness(), /not installed/)
})

test('enabling funnel surfaces the tailnet hostname, and a refusal is translated', async () => {
  const enabled = createTailscaleProvider({
    binary: 'tailscale',
    run: fakeTailscale({
      'funnel --bg 3080': { code: 0, stdout: 'Available on the internet', stderr: '' },
      'funnel status': { code: 0, stdout: 'https://laptop.tail1.ts.net (Funnel on)\n|-- / proxy http://127.0.0.1:3080', stderr: '' },
      'status --json': { code: 0, stdout: RUNNING, stderr: '' },
    }),
  })
  const handle = enabled.launch({ targetUrl: 'http://127.0.0.1:3080', settings: {} })
  const [url] = await once(handle, 'url')
  assert.equal(url, 'https://laptop.tail1.ts.net/')
  assert.equal(handle.stop(), true)

  const refused = createTailscaleProvider({
    binary: 'tailscale',
    run: fakeTailscale({
      'funnel --bg 3080': {
        code: 1,
        stdout: '',
        stderr: 'Funnel is not enabled on your tailnet.\nTo enable, visit: https://login.tailscale.com/f/funnel',
      },
    }),
  })
  const failing = refused.launch({ targetUrl: 'http://127.0.0.1:3080', settings: {} })
  const exited = once(failing, 'exit')
  const [error] = await once(failing, 'error')
  assert.match(error.message, /not enabled for this tailnet/)
  await exited
})

test('a concrete LAN bind is the funnel target', async () => {
  const enabled = createTailscaleProvider({
    binary: 'tailscale',
    run: fakeTailscale({
      'funnel --bg http://192.168.1.5:3080': { code: 0, stdout: 'Available on the internet', stderr: '' },
      'funnel status': { code: 0, stdout: 'https://laptop.tail1.ts.net (Funnel on)\n|-- / proxy http://192.168.1.5:3080', stderr: '' },
      'status --json': { code: 0, stdout: RUNNING, stderr: '' },
    }),
  })
  const handle = enabled.launch({ targetUrl: 'http://192.168.1.5:3080', settings: {} })
  const [url] = await once(handle, 'url')
  assert.equal(url, 'https://laptop.tail1.ts.net/')
  assert.equal(handle.stop(), true)
})
