/**
 * The ingress-provider contract: everything specific to one way of publishing
 * the local GUI, expressed once so the tunnel manager, the runtime, the pairing
 * gate and the public-base keeper never learn a backend's name.
 *
 * A provider is a compile-time entry in the registry (`providers/index.ts`),
 * not a plugin: adding a backend is one module, one registry line, its locale
 * strings and its tests.
 */

/** The ids a `tunnel` setting resolves to; `off` is the absence of a provider. */
export type ProviderId = 'quick' | 'named'

/** One scalar setting a provider reads; labels and validation live in the client. */
export interface ProviderField {
  /** Config key the settings form edits (flat and scalar by contract). */
  id: 'tunnelHost' | 'tunnelToken'
  /** Secret fields are redacted from every read-back view. */
  secret?: boolean
}

/** The settings slice a provider plans from. */
export interface PlanInput {
  tunnel?: string
  tunnelHost?: string
  tunnelToken?: string
}

/** Why a provider refused its settings, as a code the panel translates. */
export type PlanProblem = 'host-missing' | 'host-invalid' | 'token-missing'

/** The outcome of planning one provider from the settings value. */
export type PlanResult =
  | { ok: true; settings: Record<string, string | undefined> }
  | { ok: false; problem?: PlanProblem }

/** What a provider needs to launch. */
export interface LaunchSpec {
  /** Local origin the backend fronts, e.g. `http://127.0.0.1:3080`. */
  targetUrl: string
  /** The provider's own resolved settings; absent keys mean "unset". */
  settings: Readonly<Record<string, string | undefined>>
}

/** The handle shape the tunnel manager drives: `url`, `exit`, `error`. */
export interface IngressHandle {
  on(event: string, listener: (...args: any[]) => void): unknown
  off(event: string, listener: (...args: any[]) => void): unknown
  stop(): boolean
}

/** One way of publishing the GUI. */
export interface IngressProvider {
  id: ProviderId
  /** Settings fields this provider reads; the form renders only these. */
  fields: readonly ProviderField[]
  /** Validate the settings and resolve the provider's own launch settings. */
  plan(input: PlanInput): PlanResult
  /** A public URL known before launch (a fixed hostname), if the provider has one. */
  publicUrlOf?(settings: Readonly<Record<string, string | undefined>>): string | undefined
  /** Resolve when the backend can launch; reject with a readable reason. */
  readiness(): Promise<void>
  /** Start the backend. Failures surface as the handle's `error`/`exit` events. */
  launch(spec: LaunchSpec): IngressHandle
  /** Set when a stable relay origin fronts this provider. */
  relay?: 'stable-origin'
}

/**
 * Whether a configured public host is a parseable http(s) URL with a host.
 * @param value - the configured host.
 * @returns whether a provider may use it as its public URL.
 */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== ''
  } catch {
    return false
  }
}
