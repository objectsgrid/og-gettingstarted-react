// npm run setup -- --google-client-id <id> [--access-point EU|US] [--origin http://localhost:5173] [--test]
//
// Sets up an ObjectsGrid Organization Account for the tickets app, and writes .env.local:
//   1. creates the account the first time, without signing in, and keeps its API keys in .objectsgrid-admin.json
//      (never committed, never printed: it holds the admin key);
//   2. lets the app's Google client sign people in (identityProviders);
//   3. adds the app's rules to the account's access policy;
//   4. limits the public API key to the app's origin and to 20,000 requests a month;
//   5. creates the hall (a Place) and the concert (an Event with a capacity of 40), once.
// Run it again at any time: each step leaves what is already done as it is.

import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    'google-client-id': { type: 'string' },
    'access-point': { type: 'string', default: 'EU' },
    origin: { type: 'string', multiple: true, default: ['http://localhost:5173'] },
    test: { type: 'boolean', default: false },
  },
});
const API = args.test ? 'https://testapis.objectsgrid.com' : 'https://apis.objectsgrid.com';
const ACCESS_POINT = args['access-point'].toUpperCase();
const SAVED = '.objectsgrid-admin.json';
const GOOGLE = 'https://accounts.google.com';
const POLICY_MARKER = '# --- tickets app ---';

if (!args['google-client-id']) {
  console.error('Give your Google OAuth client id: npm run setup -- --google-client-id <id>.apps.googleusercontent.com');
  process.exit(1);
}

async function call(path, { key, method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  // the API key says which region keeps the account; only creating it names the region
  if (key) headers.Authorization = `Bearer ${key}`;
  else headers['X-ObjectsGrid-AccessPoint'] = ACCESS_POINT;
  const response = await fetch(API + path, { method, headers, body: body && JSON.stringify(body) });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : null;
}

// 1. The account, created once; its keys stay in SAVED.
let saved = existsSync(SAVED) ? JSON.parse(readFileSync(SAVED, 'utf8')) : null;
if (!saved) {
  const created = await call('/organizationaccounts', { method: 'POST', body: { name: 'Concert tickets demo' } });
  saved = { api: API, accessPoint: ACCESS_POINT, account: created.id, bootstrap: created.bootstrap };
  writeFileSync(SAVED, JSON.stringify(saved, null, 2));
  chmodSync(SAVED, 0o600);
  console.log(`Created Organization Account ${created.id} (${ACCESS_POINT}). Its API keys and binding link are in ${SAVED}.`);
} else if (saved.api !== API || saved.accessPoint !== ACCESS_POINT) {
  console.error(`${SAVED} is for ${saved.api} (${saved.accessPoint}): run with the same options, or move it away to start over.`);
  process.exit(1);
}
const admin = saved.bootstrap.admin.accessToken;
const account = saved.account;

// 2. The app's Google client signs people in to this account.
const org = await call(`/organizationaccounts/${account}`, { key: admin });
const providers = org.identityProviders || [];
let google = providers.find((p) => p.issuer === GOOGLE);
if (!google) {
  google = { issuer: GOOGLE, clientIds: [] };
  providers.push(google);
}
if (!google.clientIds.includes(args['google-client-id'])) {
  google.clientIds.push(args['google-client-id']);
  await call(`/organizationaccounts/${account}`, { key: admin, method: 'PUT', body: { ...org, identityProviders: providers } });
  console.log('Google client added to identityProviders.');
}

// 3. The app's rules, at the end of the account's policy after POLICY_MARKER: added the first time, replaced when
// policy.rego changed.
const policyID = `abac-policy--${account}`;
const policy = await call(`/abacpolicies/${policyID}`, { key: admin });
const rules = readFileSync(new URL('./policy.rego', import.meta.url), 'utf8');
const at = policy.policy.indexOf(POLICY_MARKER);
const before = at < 0 ? `${policy.policy}\n` : policy.policy.slice(0, at);
const wanted = `${before}${POLICY_MARKER}\n${rules}`;
if (wanted !== policy.policy) {
  await call(`/abacpolicies/${policyID}`, { key: admin, method: 'PUT', body: { ...policy, policy: wanted } });
  console.log(`Access policy: the tickets app rules ${at < 0 ? 'added' : 'updated'}.`);
}

// 4. The public key works only from the app's pages, and within a monthly budget.
const anonymous = saved.bootstrap.anonymous.serviceAccount.id;
const publicAccount = await call(`/serviceaccounts/${anonymous}`, { key: admin });
await call(`/serviceaccounts/${anonymous}`, { key: admin, method: 'PUT',
  body: { ...publicAccount, allowedOrigins: args.origin, monthlyRequestLimit: 20000 } });

// 5. The hall and the concert, once.
if (!saved.event) {
  const hall = await call('/places', { key: admin, method: 'POST', body: {
    name: [{ at_language: 'en', at_value: 'The Lantern Hall' }],
    address: { streetAddress: '1 Harbour Street', postalCode: '1100-148', addressLocality: 'Lisbon', addressCountry: 'PT' },
  } });
  const start = new Date(Date.now() + 30 * 24 * 3600 * 1000);
  start.setUTCHours(19, 0, 0, 0);
  const concert = await call('/events', { key: admin, method: 'POST', body: {
    name: [{ at_language: 'en', at_value: 'Night Strings: a chamber concert' }],
    additionalType: 'MusicEvent',
    startDate: start.toISOString().replace('.000Z', 'Z'),
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: { at_id: hall.at_id },
    maximumAttendeeCapacity: 40,
  } });
  saved.event = concert.id;
  writeFileSync(SAVED, JSON.stringify(saved, null, 2));
  console.log(`Created the concert, Event ${concert.id}, in ${hall.id}.`);
}

// The page's settings: all public. The admin key stays in SAVED.
writeFileSync('.env.local', [
  `VITE_OBJECTSGRID_API=${API}`,
  `VITE_OBJECTSGRID_ACCOUNT=${account}`,
  `VITE_OBJECTSGRID_PUBLIC_KEY=${saved.bootstrap.anonymous.accessToken}`,
  `VITE_OBJECTSGRID_EVENT=${saved.event}`,
  `VITE_GOOGLE_CLIENT_ID=${args['google-client-id']}`,
  '',
].join('\n'));
console.log('Wrote .env.local. Start the app: npm run dev');
