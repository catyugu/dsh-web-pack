/**
 * The Tailscale Funnel ingress provider.
 *
 * Funnel publishes one local port at `https://<machine>.<tailnet>.ts.net`
 * through the tailscaled agent the machine already runs: nothing is downloaded,
 * no token is configured, the hostname is the node's tailnet name (fixed for
 * the life of the node), and TLS is issued by Tailscale. It needs the node to
 * be logged in and Funnel to be enabled for the tailnet, so both refusals are
 * translated into a readable error instead of surfacing a raw CLI string.
 *
 * `tailscale funnel --bg <port>` persists in tailscaled's serve config, so
 * there is no child process to supervise: the handle verifies the mapping and
 * reports the URL, then the manager's public-URL watchdog owns liveness.
 * Stopping removes the HTTPS:443 mapping this provider created.
 *
 * Funnel only serves 443, 8443 and 10000; this provider pins 443 so the public
 * URL needs no port suffix.
 */

import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import type { IngressHandle, IngressProvider } from './types.ts'

/** Environment variable pointing the row at a non-default tailscale binary. */
const BINARY_OVERRIDE_ENV = 'DSH_REMOTE_TAILSCALE_BIN'

/** The Funnel listener this provider owns (the only one without a port suffix). */
const FUNNEL_HTTPS_PORT = '443'

/** How long one tailscale command may take before it is abandoned. */
const COMMAND_TIMEOUT_MS = 20_000

/**
 * Where the tailscale CLI lives on this platform.
 * @param env - environment to read the override from.
 * @param platform - the target platform (injectable for tests).
 * @returns the absolute binary path.
 */
export function tailscaleBinaryPath(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string {
  const override = env[BINARY_OVERRIDE_ENV]
  if (override !== undefined && override.trim() !== '') return override.trim()
  if (platform === 'win32') return 'C:\\Program Files\\Tailscale\\tailscale.exe'
  if (platform === 'darwin') return '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
  return '/usr/bin/tailscale'
}

/** One finished tailscale invocation. */
export interface CommandResult {
  code: number
  stdout: string
  stderr: string
}

/** Run the tailscale CLI (injectable so the provider is testable without it). */
export type CommandRunner = (binary: string, args: readonly string[]) => Promise<CommandResult>

/**
 * Run one tailscale command with a time box, capturing both streams.
 * @param binary - the CLI path.
 * @param args - argv after the executable.
 * @returns the exit code and captured output.
 */
export function runTailscale(binary: string, args: readonly string[]): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    execFile(binary, [...args], { timeout: COMMAND_TIMEOUT_MS, windowsHide: true }, (error, stdout, stderr) => {
      if (error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT') {
        reject(new Error(`Tailscale is not installed (looked for ${binary}); install it or set ${BINARY_OVERRIDE_ENV}`))
        return
      }
      // A non-zero exit is a result, not a transport failure: the caller reads
      // the message out of stderr.
      if (error !== null && typeof (error as { code?: unknown }).code !== 'number') {
        reject(error)
        return
      }
      resolve({ code: error === null ? 0 : Number((error as { code?: unknown }).code ?? 1), stdout, stderr })
    })
  })
}

/**
 * Read `BackendState` out of `tailscale status --json`.
 * @param stdout - the command's JSON output.
 * @returns the state (e.g. `Running`, `NeedsLogin`), or undefined when unparseable.
 */
export function backendStateOf(stdout: string): string | undefined {
  try {
    const status = JSON.parse(stdout) as { BackendState?: unknown }
    return typeof status.BackendState === 'string' ? status.BackendState : undefined
  } catch {
    return undefined
  }
}

/**
 * Read the node's tailnet DNS name out of `tailscale status --json`.
 * @param stdout - the command's JSON output.
 * @returns the hostname without its trailing dot, or undefined when unparseable.
 */
export function dnsNameOf(stdout: string): string | undefined {
  try {
    const status = JSON.parse(stdout) as { Self?: { DNSName?: unknown } }
    const name = status.Self?.DNSName
    if (typeof name !== 'string' || name === '') return undefined
    return name.replace(/\.$/, '').toLowerCase()
  } catch {
    return undefined
  }
}

/**
 * Turn a failed `tailscale funnel` into the sentence the panel should show.
 * @param result - the failed invocation.
 * @returns a readable reason.
 */
export function funnelFailureOf(result: CommandResult): string {
  const text = `${result.stdout}\n${result.stderr}`
  if (/Funnel is not enabled on your tailnet/i.test(text)) {
    return 'Tailscale Funnel is not enabled for this tailnet; open the enable link Tailscale printed and retry'
  }
  if (/not logged in|NeedsLogin/i.test(text)) {
    return 'Tailscale is not logged in on this machine; run `tailscale up` and retry'
  }
  const line = text.split('\n').map(part => part.trim()).find(part => part !== '')
  return line === undefined ? `tailscale funnel failed (exit ${String(result.code)})` : line
}

/** Injectable seams of the Tailscale provider. */
export interface TailscaleSeams {
  /** Binary path override (defaults to {@link tailscaleBinaryPath}). */
  binary?: string
  /** Command runner (defaults to the real CLI). */
  run?: CommandRunner
  /** Line log for diagnostics. */
  log?: (message: string) => void
}

/** The port a local origin names. */
function portOf(targetUrl: string): string {
  try {
    return new URL(targetUrl).port
  } catch {
    return ''
  }
}

/**
 * The target argument for `tailscale funnel --bg`: the port form reaches
 * loopback only, so a server bound to a concrete LAN address needs the full
 * local URL.
 */
function funnelTargetOf(targetUrl: string): string | undefined {
  const port = portOf(targetUrl)
  if (port === '') return undefined
  const hostname = new URL(targetUrl).hostname
  const loopback = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1'
  return loopback ? port : targetUrl
}

/**
 * Build the provider over a set of seams.
 * @param seams - binary/runner overrides, used by tests.
 * @returns the provider the registry ships.
 */
export function createTailscaleProvider(seams: TailscaleSeams = {}): IngressProvider {
  const binary = (): string => seams.binary ?? tailscaleBinaryPath()
  const run = seams.run ?? runTailscale
  const log = seams.log ?? (() => {})

  return {
    id: 'tailscale',
    // Funnel needs no input: the node's tailnet name is the public hostname.
    fields: [],
    plan() {
      return { ok: true, settings: {} }
    },
    async readiness() {
      let status: CommandResult
      try {
        status = await run(binary(), ['status', '--json'])
      } catch (error) {
        // A missing CLI is already phrased for the user.
        throw error instanceof Error ? error : new Error(String(error))
      }
      const state = backendStateOf(status.stdout)
      if (state === undefined) {
        throw new Error('tailscale status did not report a backend state; is the Tailscale daemon running?')
      }
      if (state === 'NeedsLogin' || state === 'NoState') {
        throw new Error('Tailscale is not logged in on this machine; run `tailscale up` and retry')
      }
      if (state !== 'Running') {
        throw new Error(`Tailscale is not running (state: ${state})`)
      }
    },
    launch(spec) {
      const handle = new EventEmitter() as unknown as IngressHandle & { emit(event: string, ...args: any[]): boolean }
      const port = portOf(spec.targetUrl)
      const funnelTarget = funnelTargetOf(spec.targetUrl)
      let stopped = false
      const fail = (message: string): void => {
        log(message)
        handle.emit('error', new Error(message))
        // An exit is what makes the manager schedule its backoff retry.
        handle.emit('exit', 1, null)
      }
      void (async () => {
        if (port === '' || funnelTarget === undefined) {
          fail(`the local origin ${spec.targetUrl} names no port`)
          return
        }
        const enabled = await run(binary(), ['funnel', '--bg', funnelTarget]).catch((error: unknown) => {
          fail(error instanceof Error ? error.message : String(error))
          return undefined
        })
        if (enabled === undefined || stopped) return
        if (enabled.code !== 0) {
          fail(funnelFailureOf(enabled))
          return
        }
        const [verification, status] = await Promise.all([
          run(binary(), ['funnel', 'status']),
          run(binary(), ['status', '--json']),
        ]).catch((error: unknown) => {
          fail(error instanceof Error ? error.message : String(error))
          return undefined
        })
        if (verification === undefined || stopped) return
        const host = dnsNameOf(status?.stdout ?? '')
        const targetAuthority = funnelTarget === port ? `127.0.0.1:${port}` : `${new URL(funnelTarget).hostname}:${port}`
        const serving = verification.code === 0 && verification.stdout.includes(targetAuthority)
        if (host === undefined || !serving) {
          fail('tailscale funnel did not confirm the mapping to this server')
          return
        }
        handle.emit('url', `https://${host}/`)
      })()
      handle.stop = (): boolean => {
        if (stopped) return true
        stopped = true
        // Best effort: removing the mapping must not block teardown, and a
        // failure only means the next launch re-applies it.
        void run(binary(), ['funnel', `--https=${FUNNEL_HTTPS_PORT}`, 'off']).catch(() => undefined)
        return true
      }
      return handle
    },
  }
}

/** The provider the registry ships: the machine's own tailscale CLI. */
export const tailscaleProvider = createTailscaleProvider()
