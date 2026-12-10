/**
 * The public-access options the settings surface offers, as data both halves
 * of the row read.
 *
 * The Host half registers one provider per id (minus `off`) and takes that
 * provider's form fields from here; the browser half renders one option per
 * entry and shows the fields its provider declares. Ids are config values and
 * field ids are config keys, so this table is what keeps the two halves from
 * drifting as backends are added.
 */

/** Every value a `tunnel` setting may hold, including `off`. */
export type IngressOptionId = 'off' | 'quick' | 'named' | 'tailscale'

/** The provider ids: everything but `off`. */
export const INGRESS_PROVIDER_IDS = ['quick', 'named', 'tailscale'] as const

/** A registered backend id. */
export type IngressProviderId = (typeof INGRESS_PROVIDER_IDS)[number]

/** One scalar config key a provider asks the user for. */
export interface IngressFieldSpec {
  /** Config key the form edits (flat and scalar by contract). */
  id: 'tunnelHost' | 'tunnelToken'
  /** Secret fields are redacted from every read-back view. */
  secret?: boolean
}

/** One selectable public-access option. */
export interface IngressOptionSpec {
  /** Value stored in the `tunnel` setting. */
  id: IngressOptionId
  /** Fields the option's provider reads; none for the others. */
  fields: readonly IngressFieldSpec[]
}

/** The ordered options, `off` first (the settings radio keeps that order). */
export const INGRESS_OPTIONS: readonly IngressOptionSpec[] = [
  { id: 'off', fields: [] },
  { id: 'quick', fields: [] },
  { id: 'named', fields: [{ id: 'tunnelHost' }, { id: 'tunnelToken', secret: true }] },
  { id: 'tailscale', fields: [] },
]

/**
 * Look one option up by its stored value.
 * @param id - a `tunnel` value.
 * @returns the option, or undefined for a value this row does not offer.
 */
export function ingressOption(id: string): IngressOptionSpec | undefined {
  return INGRESS_OPTIONS.find(option => option.id === id)
}

/**
 * Whether a stored value names a provider that has its own option entry.
 * @param id - a `tunnel` value.
 * @returns whether it is one of {@link INGRESS_PROVIDER_IDS}.
 */
export function isIngressProviderId(id: string): id is IngressProviderId {
  return (INGRESS_PROVIDER_IDS as readonly string[]).includes(id)
}
