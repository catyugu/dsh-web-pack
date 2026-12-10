/**
 * The tunnel lifecycle manager: one spawned-or-daemonized backend at a time,
 * with URL surfacing, crash-restart backoff, and a public-URL readiness
 * watchdog.
 *
 * This manager owns policy and knows nothing about a backend: readiness and
 * launch come from the provider the target names (`providers/index.ts`), so a
 * new backend never edits this file. All seams — the launch factory, the
 * readiness check, the URL probe, timers — are injectable, which is what makes
 * the whole lifecycle unit-testable without a real binary or network.
 *
 * 'running' is not a terminal state: a connector can lose its edge registration
 * while its process keeps living, which leaves a hostname that no longer
 * resolves. The watchdog below probes the public URL of a running tunnel and
 * reuses the crash-restart path when it stops answering, so the backend is
 * re-registered against a fresh address instead of proxying a dead one.
 */

import { EventEmitter } from 'node:events'
import { providerOf } from './providers/index.ts'
import type { IngressHandle, ProviderId } from './providers/types.ts'

/** The observable tunnel lifecycle the settings/panel surfaces render. */
export type TunnelPhase = 'stopped' | 'starting' | 'running' | 'failed'

/**
 * What the manager should run: one registered backend plus the settings it
 * needs. The provider decides what those settings mean; the manager only
 * forwards them.
 */
export interface TunnelTarget {
  /** The backend to run. */
  provider: ProviderId
  /** Local origin the backend fronts. */
  targetUrl: string
  /** The provider's own plan settings (e.g. a fixed hostname and a token). */
  settings: Record<string, string | undefined>
}

/** Compare two targets for the start idempotence check. */
function sameTarget(left: TunnelTarget | undefined, right: TunnelTarget): boolean {
  if (left === undefined) return false
  return JSON.stringify(left) === JSON.stringify(right)
}

/** One tunnel status frame. */
export interface TunnelInfo {
  phase: TunnelPhase
  /** The public URL, once the backend reports it. */
  url?: string
  /** Human-readable failure detail (readiness, URL timeout, spawn error). */
  error?: string
}

/** The tunnel handle subset this manager uses (a provider's handle fits). */
export type TunnelHandle = IngressHandle

/**
 * Probe one public tunnel URL from the host. Resolves true when the URL is
 * served (any HTTP answer below 500 — a harness without credentials answers
 * 401/403, which is a healthy round trip), false for a DNS failure, a refused
 * connection, a timeout, or a 5xx edge error — the shapes a tunnel that lost
 * its edge registration produces.
 *
 * The probe must never reject: the watchdog reads a rejection as a dead
 * tunnel and restarts on it, so a local programming error would otherwise
 * recycle working tunnels forever.
 * @param url - the tunnel's public URL.
 * @param timeoutMs - how long one probe may take.
 * @returns whether the URL answered as a live origin.
 */
export async function probeTunnelUrl(url: string, timeoutMs: number): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, timeoutMs)
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      signal: controller.signal,
    })
    // Drain so the connection is reusable instead of half-read.
    await response.body?.cancel().catch(() => undefined)
    return response.status < 500
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** Default probe: the real network round trip. */
async function defaultProbe(url: string, timeoutMs: number): Promise<boolean> {
  return await probeTunnelUrl(url, timeoutMs)
}

/** Injectable seams (defaults resolve the target's provider). */
export interface TunnelManagerOptions {
  /** Launch one backend for the target. */
  factory?: (target: TunnelTarget) => TunnelHandle
  /** Make sure the target's backend can launch, installing what it needs. */
  ensureReady?: (target: TunnelTarget) => Promise<void>
  /** Wait up to this long for the tunnel URL before failing the attempt. */
  urlTimeoutMs?: number
  /** First restart delay after an unexpected failure (exponential base). */
  restartBaseMs?: number
  /** Cap on the exponential restart delay. */
  restartMaxMs?: number
  /** Timer source (injected in tests). */
  timer?: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(t: unknown): void }
  /** Probe one public URL; false means the tunnel stopped answering. */
  probe?: (url: string, timeoutMs: number) => Promise<boolean>
  /** How often to probe the public URL of a running tunnel (0 disables it). */
  healthCheckIntervalMs?: number
  /** Consecutive probe failures after which the tunnel is restarted. */
  healthCheckFailures?: number
  /** How long one probe may take. */
  probeTimeoutMs?: number
}

/** How often a running tunnel's public URL is probed. */
export const DEFAULT_HEALTH_CHECK_INTERVAL_MS = 60_000
/** Consecutive failed probes before the tunnel is declared dead. */
export const DEFAULT_HEALTH_CHECK_FAILURES = 2
/** How long one public-URL probe may take. */
export const DEFAULT_PROBE_TIMEOUT_MS = 10_000

/**
 * Default launch: run the target's provider.
 * @param target - the backend and its settings.
 * @returns the provider's handle.
 */
function defaultFactory(target: TunnelTarget): TunnelHandle {
  return providerOf(target.provider).launch({ targetUrl: target.targetUrl, settings: target.settings })
}

/**
 * Default readiness: ask the target's provider to prepare itself.
 * @param target - the backend to prepare.
 */
async function defaultEnsureReady(target: TunnelTarget): Promise<void> {
  await providerOf(target.provider).readiness()
}

/** Node timers. */
const nodeTimer = { setTimeout, clearTimeout }

/**
 * Own the lifecycle of one auto-tunnel: start/stop, URL surfacing, and
 * crash-restart backoff.
 */
export class TunnelManager {
  private readonly factory: (target: TunnelTarget) => TunnelHandle
  private readonly ensureReady: (target: TunnelTarget) => Promise<void>
  private readonly urlTimeoutMs: number
  private readonly restartBaseMs: number
  private readonly restartMaxMs: number
  private readonly timer: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(t: unknown): void }
  private readonly probe: (url: string, timeoutMs: number) => Promise<boolean>
  private readonly healthCheckIntervalMs: number
  private readonly healthCheckFailures: number
  private readonly probeTimeoutMs: number

  private phase: TunnelPhase = 'stopped'
  private url: string | undefined
  private error: string | undefined
  private target: TunnelTarget | undefined
  private handle: TunnelHandle | undefined
  private urlTimer: unknown | undefined
  private restartTimer: unknown | undefined
  private healthTimer: unknown | undefined
  private healthFailures = 0
  private attempts = 0
  // Generation counter: a stale ensureReady resolution from an earlier
  // start() must not spawn a second handle after a stop/start cycle.
  private generation = 0
  private stopping = false
  private readonly urlListeners = new Set<(url: string) => void>()
  private readonly phaseListeners = new Set<(info: TunnelInfo) => void>()

  /**
   * @param options - seams; defaults resolve the target's provider.
   */
  constructor(options: TunnelManagerOptions = {}) {
    this.factory = options.factory ?? defaultFactory
    this.ensureReady = options.ensureReady ?? defaultEnsureReady
    this.urlTimeoutMs = options.urlTimeoutMs ?? 30_000
    this.restartBaseMs = options.restartBaseMs ?? 5_000
    this.restartMaxMs = options.restartMaxMs ?? 60_000
    this.timer = options.timer ?? nodeTimer
    this.probe = options.probe ?? defaultProbe
    this.healthCheckIntervalMs = options.healthCheckIntervalMs ?? DEFAULT_HEALTH_CHECK_INTERVAL_MS
    this.healthCheckFailures = options.healthCheckFailures ?? DEFAULT_HEALTH_CHECK_FAILURES
    this.probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
  }

  /** The current status frame. */
  get info(): TunnelInfo {
    return {
      phase: this.phase,
      ...(this.url !== undefined ? { url: this.url } : {}),
      ...(this.error !== undefined ? { error: this.error } : {}),
    }
  }

  /**
   * Start (or keep) a tunnel toward `target`. Restarting with a different
   * target tears the old tunnel down first; restarting with the same target
   * while running is a no-op.
   *
   * The URL surfaces when the backend reports it: a minted hostname for a quick
   * tunnel, the first registered edge connection for a named one.
   * @param target - the backend, its local origin, and its settings.
   */
  start(target: TunnelTarget): void {
    if (sameTarget(this.target, target) && (this.phase === 'starting' || this.phase === 'running')) return
    this.teardown()
    this.stopping = false
    this.target = target
    this.attempts = 0
    this.generation += 1
    this.attempt()
  }

  /** Stop the tunnel for good: no restarts, no state. */
  stop(): void {
    this.teardown()
    this.stopping = false
    this.target = undefined
    this.setPhase('stopped')
  }

  /** Alias of {@link stop} for plugin-effect disposal. */
  dispose(): void {
    this.stop()
  }

  /** Subscribe to minted tunnel URLs (fire-and-forget duplicates dropped). */
  onUrl(listener: (url: string) => void): () => void {
    this.urlListeners.add(listener)
    return () => { this.urlListeners.delete(listener) }
  }

  /** Subscribe to every phase change. */
  onPhase(listener: (info: TunnelInfo) => void): () => void {
    this.phaseListeners.add(listener)
    return () => { this.phaseListeners.delete(listener) }
  }

  private attempt(): void {
    if (this.stopping || this.target === undefined) return
    const gen = this.generation
    const target = this.target
    this.setPhase('starting')
    this.handle = undefined
    this.url = undefined
    this.error = undefined
    void this.ensureReady(target).then(() => {
      if (this.stopping || this.target === undefined || gen !== this.generation) return
      const handle = this.factory(target)
      this.handle = handle
      this.urlTimer = this.timer.setTimeout(() => {
        // The tunnel never reported a URL: kill it and retry with backoff.
        this.fail('timed out waiting for the tunnel URL')
      }, this.urlTimeoutMs)
      handle.on('url', (value: string) => {
        if (this.handle !== handle) return
        this.handleUrl(value)
      })
      handle.on('exit', () => {
        if (this.handle !== handle) return
        this.handleExit()
      })
      handle.on('error', (value: unknown) => {
        // Spawn/connection errors usually precede an exit; the exit path owns
        // restart, this only records diagnostics while the process still lives.
        if (this.handle !== handle || this.phase !== 'starting') return
        this.error = value instanceof Error ? value.message : String(value)
      })
    }).catch((value: unknown) => {
      // Readiness failed (no binary, no backend, no network): report it.
      if (this.stopping || this.target === undefined || gen !== this.generation) return
      const message = value instanceof Error ? value.message : String(value)
      this.fail(`could not prepare the tunnel backend: ${message}`)
    })
  }

  private handleUrl(value: string): void {
    if (this.urlTimer !== undefined) {
      this.timer.clearTimeout(this.urlTimer)
      this.urlTimer = undefined
    }
    this.url = value
    this.error = undefined
    this.attempts = 0
    this.setPhase('running')
    // The URL is out; from here the connector can still lose its edge
    // registration without the process exiting, so readiness is supervised.
    this.startHealthWatch(value)
    for (const listener of this.urlListeners) {
      try {
        listener(value)
      } catch {
        // A throwing subscriber must not break the emit loop.
      }
    }
  }

  /**
   * Watch the readiness of a running tunnel. A backend can keep its process
   * alive while every edge connection is gone, leaving an address that no
   * longer resolves: a bounded number of consecutive probe failures ends the
   * attempt through the ordinary fail/backoff path.
   * @param url - the URL to probe until it stops answering.
   */
  private startHealthWatch(url: string): void {
    this.stopHealthWatch()
    // A phase listener may have stopped the tunnel or replaced its target
    // while this URL was being announced; only a live running phase schedules.
    if (this.stopping || this.phase !== 'running') return
    if (this.healthCheckIntervalMs <= 0 || this.healthCheckFailures <= 0) return
    this.healthFailures = 0
    const schedule = (): void => {
      this.healthTimer = this.timer.setTimeout(() => {
        this.healthTimer = undefined
        void this.healthCheck(url)
      }, this.healthCheckIntervalMs)
    }
    schedule()
  }

  /** One probe round of the running tunnel's public URL. */
  private async healthCheck(url: string): Promise<void> {
    // The tunnel may have been stopped, failed, or replaced while the probe
    // was in flight; only a still-running tunnel toward this same URL is
    // judged by the result.
    if (this.stopping || this.phase !== 'running' || this.url !== url) return
    let alive = false
    try {
      alive = await this.probe(url, this.probeTimeoutMs)
    } catch {
      alive = false
    }
    if (this.stopping || this.phase !== 'running' || this.url !== url) return
    if (alive) {
      this.healthFailures = 0
    } else {
      this.healthFailures += 1
      if (this.healthFailures >= this.healthCheckFailures) {
        this.fail('the tunnel stopped answering on its public URL')
        return
      }
    }
    this.healthTimer = this.timer.setTimeout(() => {
      this.healthTimer = undefined
      void this.healthCheck(url)
    }, this.healthCheckIntervalMs)
  }

  /** Cancel the readiness watchdog (teardown, restart, stop). */
  private stopHealthWatch(): void {
    if (this.healthTimer !== undefined) {
      this.timer.clearTimeout(this.healthTimer)
      this.healthTimer = undefined
    }
    this.healthFailures = 0
  }

  private handleExit(): void {
    // The exit handler is detached during teardown, so reaching this point
    // means an unexpected death: fail the current phase and schedule a retry.
    if (this.stopping) return
    this.fail('the tunnel process exited unexpectedly')
  }

  private fail(message: string): void {
    if (this.stopping) return
    this.url = undefined
    this.error = message
    if (this.handle !== undefined) {
      this.handle.stop()
      this.handle = undefined
    }
    if (this.urlTimer !== undefined) {
      this.timer.clearTimeout(this.urlTimer)
      this.urlTimer = undefined
    }
    this.stopHealthWatch()
    this.setPhase('failed')
    this.attempts += 1
    const delay = Math.min(this.restartBaseMs * 2 ** (this.attempts - 1), this.restartMaxMs)
    this.restartTimer = this.timer.setTimeout(() => {
      this.restartTimer = undefined
      this.attempt()
    }, delay)
  }

  /** Stop the current process and cancel every pending timer (no phase change). */
  private teardown(): void {
    this.stopping = true
    this.stopHealthWatch()
    if (this.urlTimer !== undefined) {
      this.timer.clearTimeout(this.urlTimer)
      this.urlTimer = undefined
    }
    if (this.restartTimer !== undefined) {
      this.timer.clearTimeout(this.restartTimer)
      this.restartTimer = undefined
    }
    if (this.handle !== undefined) {
      this.handle.stop()
      this.handle = undefined
    }
  }

  private setPhase(phase: TunnelPhase): void {
    this.phase = phase
    const info = this.info
    for (const listener of this.phaseListeners) {
      try {
        listener(info)
      } catch {
        // A throwing subscriber must not break the emit loop.
      }
    }
  }
}
