/**
 * LAN address derivation for the pairing URLs. Mirrors the dsh CLI's
 * boot-time sampling (apps/cli/src/app-cli-entry.ts `resolveLanTrust`): the
 * pairing links may only name addresses the /api trust fence was configured
 * with, so the same non-internal IPv4 derivation applies here — an external
 * plugin cannot read the CLI's sampled snapshot, but the fence accepts
 * exactly these literals, which is the property that matters.
 */

import { networkInterfaces } from 'node:os'

/**
 * Non-internal IPv4 interface addresses of this machine — the IP-literal
 * authorities an all-interfaces bind is reachable by on the LAN.
 * @returns the addresses in interface order (possibly empty).
 */
export function lanIPv4Addresses(): string[] {
  return Object.values(networkInterfaces()).flat()
    .filter((iface): iface is NonNullable<typeof iface> => { return iface !== undefined && iface.family === 'IPv4' && !iface.internal })
    .map(iface => iface.address)
}

/** Whether one IPv4 literal is an RFC 1918 private LAN address. */
function isPrivateLanAddress(address: string): boolean {
  const parts = address.split('.').map(Number)
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false
  const [a, b] = parts
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

/**
 * The concrete local address the LAN bind should pin. An RFC 1918 address is
 * preferred over a VPN/Tailscale address; when only a non-private interface is
 * available, the first non-internal IPv4 address is used so the toggle still
 * binds one real local interface instead of the wildcard 0.4.0 rejects.
 * @returns the address, or undefined when the machine has no non-internal IPv4.
 */
export function lanBindHost(): string | undefined {
  const addresses = lanIPv4Addresses()
  return addresses.find(isPrivateLanAddress) ?? addresses[0]
}
