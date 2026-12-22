import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limiterKey } from '../../server/limiter.js';

const KEYS = {
  '203.0.113.7': '203.0.113.7',
  '2001:db8:1:2:3:4:5:6': '2001:db8:1:2::/64',
  '2001:db8:1:2:ffff:ffff:ffff:ffff': '2001:db8:1:2::/64', // same home, another address
  '2001:DB8:0001:0002::9': '2001:db8:1:2::/64', // same again, written differently
  '2001:db8:1:3::9': '2001:db8:1:3::/64', // the neighbour
  '2001:db8::1': '2001:db8:0:0::/64',
  '2001:db8:0:0:1::1': '2001:db8:0:0::/64',
  '2001:db8:0:1::': '2001:db8:0:1::/64',
  '::1': '0:0:0:0::/64',
  '::': '0:0:0:0::/64',
  'fe80::': 'fe80:0:0:0::/64',
  '::ffff:203.0.113.7': '203.0.113.7',
  '::ffff:cb00:7107': '203.0.113.7',
  '0:0:0:0:0:ffff:203.0.113.8': '203.0.113.8',
  '::fffe:203.0.113.7': '0:0:0:0::/64', // looks mapped, is not
};
for (const [ip, key] of Object.entries(KEYS)) test(`${ip} counts as ${key}`, () => assert.equal(limiterKey(ip), key));

test('missing or unreadable addresses share one bucket', () => {
  for (const ip of [null, '', 'x', '1.2.3', '1.2.3.4, 5.6.7.8', '2001:db8', '1::2::3', '::1]/@evil.example', 'fe80::1%eth0']) assert.equal(limiterKey(ip), 'unknown', String(ip));
});
