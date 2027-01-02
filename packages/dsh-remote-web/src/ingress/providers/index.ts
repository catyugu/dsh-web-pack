/**
 * The ingress registry and the settings-to-plan mapping.
 *
 * One table is the whole list of backends: the tunnel manager resolves
 * readiness and launch through it, the runtime resolves the provider of a plan,
 * and the settings surface reads the same table for the options it offers and
 * the fields each option needs. Adding a backend never edits this file's
 * callers.
 */

import { namedProvider, quickProvider } from './cloudflared.ts'
import { tailscaleProvider } from './tailscale.ts'
import type { IngressProvider, PlanInput, PlanProblem, ProviderId } from './types.ts'

/** Every backend this row ships, keyed by the `tunnel` value that selects it. */
export const PROVIDERS: Record<ProviderId, IngressProvider> = {
  quick: quickProvider,
  named: namedProvider,
  tailscale: tailscaleProvider,
}

/** Why a plan refused, in the words the panel and the log show. */
export const PLAN_PROBLEMS: Record<PlanProblem, string> = {
  'host-missing': 'the fixed-domain tunnel needs its public hostname',
  'host-invalid': 'the fixed-domain tunnel hostname is not an http(s) URL',
  'token-missing': 'the fixed-domain tunnel needs its Cloudflare tunnel token',
}

/** The runtime plan: a provider plus what it needs to launch, or `off`. */
export type IngressPlan =
  | { mode: 'off'; problem?: PlanProblem }
  | { mode: ProviderId; targetUrl: string; settings: Record<string, string | undefined> }

/**
 * Resolve a settings value to one plan.
 *
 * An unknown mode is `off`. A provider that refuses its own settings is `off`
 * too, carrying the problem it named so the panel can say what is missing
 * instead of leaving the row silently public-less.
 * @param value - the resolved settings slice that drives the tunnel.
 * @param port - the local webServer port the backend fronts.
 * @param host - the local webServer bind address the backend fronts.
 * @returns the plan the runtime applies.
 */
export function planOf(value: PlanInput, port: number, host: string): IngressPlan {
  const provider = (PROVIDERS as Record<string, IngressProvider | undefined>)[value.tunnel ?? '']
  if (provider === undefined) return { mode: 'off' }
  const result = provider.plan(value)
  if (!result.ok) {
    return result.problem === undefined ? { mode: 'off' } : { mode: 'off', problem: result.problem }
  }
  return {
    mode: provider.id,
    targetUrl: `http://${hostForUrl(host)}:${String(port)}`,
    settings: result.settings,
  }
}

/** Bracket a bare IPv6 literal so it can sit in a URL authority. */
function hostForUrl(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
}

/**
 * The provider behind one plan mode.
 * @param id - a registered provider id.
 * @returns its provider.
 */
export function providerOf(id: ProviderId): IngressProvider {
  return PROVIDERS[id]
}
