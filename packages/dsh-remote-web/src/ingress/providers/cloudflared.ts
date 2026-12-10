/**
 * The Cloudflare ingress providers: the accountless quick tunnel and the
 * account named tunnel. Both run the cloudflared binary this package owns and
 * downloads (`../cloudflared.ts`); this module is the only place that knows the
 * binary's readiness policy and the two spawn shapes.
 *
 * The quick tunnel mints its hostname at start, so it publishes no URL before
 * launch and rides the stable relay origin when one registers. The named tunnel
 * serves a hostname the operator mapped in the Cloudflare dashboard: the plan
 * carries it, so the public base is known before the process runs.
 */

import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import {
  cloudflaredBinaryPath,
  ensureCloudflaredBinary,
  spawnNamedTunnel,
  spawnQuickTunnel,
} from '../cloudflared.ts'
import { ingressOption } from '../../ingress-catalog.ts'
import { isHttpUrl, type IngressHandle, type IngressProvider } from './types.ts'

/** Time box for the `--version` probe that validates a staged binary. */
const BINARY_PROBE_TIMEOUT_MS = 10_000

/** How many archive downloads one process may attempt before giving up. */
export const MAX_BINARY_INSTALL_ATTEMPTS = 3

/**
 * Probe whether the binary at `path` actually executes on this machine. The
 * desktop payload stages one dependency tree for every shipped OS/arch, so a
 * binary can exist with the wrong architecture (the arm64 darwin
 * `bin/cloudflared` on an x64 mac); existence alone must not skip the
 * reinstall.
 * @param executable - the binary to probe.
 * @returns whether it ran successfully.
 */
export function binaryRuns(executable: string): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const child = spawn(executable, ['--version'], { stdio: 'ignore' })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolvePromise(false)
    }, BINARY_PROBE_TIMEOUT_MS)
    child.once('error', () => { clearTimeout(timer); resolvePromise(false) })
    child.once('exit', (code) => { clearTimeout(timer); resolvePromise(code === 0) })
  })
}

/** Injectable seams of the default binary readiness (tests swap them all). */
export interface BinaryReadinessSeams {
  exists?: (path: string) => boolean
  runs?: (executable: string) => Promise<boolean>
  install?: (path: string) => Promise<unknown>
}

/**
 * Build the readiness policy over a binary path: skip when the binary has
 * already proven runnable in this process, validate an existing file before
 * trusting it (a stale or wrong-arch binary must not disable the reinstall),
 * and re-fetch the current platform binary otherwise.
 * @param executable - the binary path.
 * @param seams - injectable probes and installer.
 * @returns the readiness check.
 */
export function createBinaryReadiness(executable: string, seams: BinaryReadinessSeams = {}): () => Promise<void> {
  const exists = seams.exists ?? existsSync
  const runs = seams.runs ?? binaryRuns
  const installBinary = seams.install ?? ((path: string) => ensureCloudflaredBinary({ path }))
  const validated = new Set<string>()
  let installs = 0
  let lastFailure: Error | undefined
  return async () => {
    if (validated.has(executable)) return
    // The manager retries forever with backoff, so a permanently unrunnable
    // binary must not re-download the whole platform archive on every attempt
    // (a wrong-arch payload would otherwise fetch it once per restart round).
    // A transient install failure still gets its retries; past the cap the
    // remembered error is rethrown until the process restarts.
    if (installs >= MAX_BINARY_INSTALL_ATTEMPTS && lastFailure !== undefined) throw lastFailure
    if (exists(executable) && await runs(executable)) {
      validated.add(executable)
      return
    }
    installs += 1
    try {
      await installBinary(executable)
      if (!(await runs(executable))) {
        throw new Error(`the cloudflared binary at ${executable} still does not run after the reinstall`)
      }
    } catch (error) {
      lastFailure = error instanceof Error ? error : new Error(String(error))
      throw lastFailure
    }
    validated.add(executable)
  }
}

/** The readiness policy both Cloudflare providers share. */
const cloudflaredReady = createBinaryReadiness(cloudflaredBinaryPath())

/**
 * Resolve when the cloudflared binary this package owns is runnable.
 * @returns a promise that rejects with the install/probe failure.
 */
export async function ensureCloudflaredReady(): Promise<void> {
  await cloudflaredReady()
}

/** The flags every tunnel mode shares (see the quick factory comment). */
const SHARED_TUNNEL_FLAGS = { '--no-autoupdate': true, '--protocol': 'http2' } as const

/**
 * Spawn flags for one quick target. `originHostHeader` stamps the Host the
 * local webserver sees: the plugin's phone-facing fence trusts the configured
 * public host (the stable relay origin, Host-bound) and the harness
 * browser-auth binds cookies to the Host authority, while the Workers relay
 * cannot control the origin-side Host at all (fetch forces it to the URL
 * authority) — so the connector must restamp it with the stable origin.
 * @param originHostHeader - the Host the origin must see, when a relay fronts it.
 * @returns the flags for {@link spawnQuickTunnel}.
 */
export function quickTunnelFlags(originHostHeader?: string): Record<string, string | boolean> {
  return originHostHeader === undefined
    ? { ...SHARED_TUNNEL_FLAGS }
    : { ...SHARED_TUNNEL_FLAGS, '--http-host-header': originHostHeader }
}

/** The event face the named adapter wraps (a cloudflared package Tunnel). */
interface NamedTunnelProcess {
  on(event: 'connected', listener: () => void): unknown
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown
  on(event: 'error', listener: (value: Error) => void): unknown
  off(event: string, listener: (...args: any[]) => void): unknown
  stop(): boolean
}

/**
 * Wrap a named-tunnel process so it fits the quick-tunnel handle shape: the
 * fixed public URL is reported through the same `url` event once the first
 * edge connection registers (cloudflared fires `connected` per connection, so
 * only the first is taken), and exit/error pass through. The manager's URL
 * timeout, crash-restart backoff, and stop semantics then stay fully
 * mode-agnostic.
 * @param inner - the running named-tunnel process.
 * @param publicUrl - the fixed public hostname ingress maps to this server.
 * @returns a handle emitting `url` once the tunnel is reachable.
 */
export function namedTunnelHandle(inner: NamedTunnelProcess, publicUrl: string): IngressHandle {
  const handle = new EventEmitter() as unknown as IngressHandle & {
    emit(event: string, ...args: any[]): boolean
  }
  let registered = false
  const onConnected = (): void => {
    // cloudflared fires `connected` per edge connection (four on a healthy
    // registration); the fixed URL only needs reporting once.
    if (registered) return
    registered = true
    handle.emit('url', publicUrl)
  }
  const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
    handle.emit('exit', code, signal)
  }
  const onError = (value: Error): void => {
    handle.emit('error', value)
  }
  inner.on('connected', onConnected)
  inner.on('exit', onExit)
  inner.on('error', onError)
  handle.stop = (): boolean => {
    inner.off('connected', onConnected)
    inner.off('exit', onExit)
    inner.off('error', onError)
    return inner.stop()
  }
  return handle
}

/** The accountless Cloudflare tunnel: a hostname minted per start. */
export const quickProvider: IngressProvider = {
  id: 'quick',
  // Nothing to ask: the binary does all the work.
  fields: ingressOption('quick')?.fields ?? [],
  // The Workers relay can sit in front of a quick tunnel and gives it a stable
  // origin, which is what lets a paired phone keep a bookmark across restarts.
  relay: 'stable-origin',
  plan() {
    return { ok: true, settings: {} }
  },
  readiness: ensureCloudflaredReady,
  launch(spec) {
    return spawnQuickTunnel(
      cloudflaredBinaryPath(),
      spec.targetUrl,
      quickTunnelFlags(spec.settings.originHostHeader),
    )
  },
}

/** The Cloudflare account tunnel: a hostname the operator maps once. */
export const namedProvider: IngressProvider = {
  id: 'named',
  fields: ingressOption('named')?.fields ?? [],
  plan(input) {
    const host = input.tunnelHost?.trim() ?? ''
    const token = input.tunnelToken?.trim() ?? ''
    if (host === '') return { ok: false, problem: 'host-missing' }
    if (!isHttpUrl(host)) return { ok: false, problem: 'host-invalid' }
    if (token === '') return { ok: false, problem: 'token-missing' }
    return { ok: true, settings: { publicUrl: host, token } }
  },
  publicUrlOf(settings) {
    return settings.publicUrl
  },
  readiness: ensureCloudflaredReady,
  launch(spec) {
    // The token travels in TUNNEL_TOKEN, never argv (see spawnNamedTunnel).
    const token = spec.settings.token ?? ''
    return namedTunnelHandle(spawnNamedTunnel(cloudflaredBinaryPath(), token), spec.settings.publicUrl ?? '')
  },
}
