import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tailnet } from '../src/adapters/tailscale.ts';

const status = (over: object) => JSON.stringify({ BackendState: 'Running', Self: { TailscaleIPs: ['fd7a:115c:a1e0::1', '100.101.102.103'], DNSName: 'Box.tail1234.ts.net.' }, ...over });

test('shouldGiveTheIPv4AddressAndTheLowercaseMagicDnsNameWhenConnected', () => {
  assert.deepEqual(tailnet(status({})), { ip: '100.101.102.103', names: ['100.101.102.103', 'box.tail1234.ts.net'] });
});

test('shouldGiveOnlyTheAddressWhenThereIsNoMagicDnsName', () => {
  assert.deepEqual(tailnet(status({ Self: { TailscaleIPs: ['100.64.0.2'] } })).names, ['100.64.0.2']);
});

test('shouldRefuseWhenTailscaleIsNotRunningOrHasNoIPv4Address', () => {
  assert.throws(() => tailnet(status({ BackendState: 'Stopped' })), /not connected \(Stopped\)/);
  assert.throws(() => tailnet(status({ Self: { TailscaleIPs: ['fd7a::1'] } })), /no Tailscale IPv4/);
  assert.throws(() => tailnet(status({ Self: { TailscaleIPs: ['192.168.1.5'] } })), /no Tailscale IPv4/);
});
