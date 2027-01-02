/**
 * The LAN-bind toggle must pin one concrete local address on DSH 0.4, whose
 * web server rejects the wildcard 0.0.0.0 that 1.0.0 wrote.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { desiredBindHost, pendingRestartOf } from '../src/ingress/lan-bind-plan.ts'
import { managedBindOf, managedBlock } from '../src/ingress/lan-bind.ts'

test('the LAN toggle pins a concrete local address, never a wildcard', () => {
  assert.equal(desiredBindHost(true, undefined, '192.168.1.20'), '192.168.1.20')
  assert.equal(desiredBindHost(false, undefined, '192.168.1.20'), '127.0.0.1')
  assert.equal(desiredBindHost(true, '10.0.0.8', '192.168.1.20'), '10.0.0.8')
  assert.equal(desiredBindHost(true, undefined, undefined), '127.0.0.1')

  const block = managedBlock('192.168.1.20', 3080)
  assert.match(block, /host: '192\.168\.1\.20'/)
  assert.doesNotMatch(block, /0\.0\.0\.0/)
  assert.deepEqual(managedBindOf(block), { host: '192.168.1.20', port: 3080 })

  assert.equal(pendingRestartOf(true, '192.168.1.20', '127.0.0.1'), true)
  assert.equal(pendingRestartOf(true, '192.168.1.20', '192.168.1.20'), false)
})
