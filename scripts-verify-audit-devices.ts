// Local end-to-end verification of audit trail + devices + heartbeat APIs.
const BASE = 'http://localhost:3000';
const jar = [];

function cookieHeader() {
  return jar.join('; ');
}

function storeCookies(res) {
  const setCookies = res.headers.getSetCookie?.() ?? [];
  for (const c of setCookies) {
    const [pair] = c.split(';');
    const name = pair.split('=')[0];
    // replace existing
    const idx = jar.findIndex((x) => x.startsWith(name + '='));
    if (idx >= 0) jar[idx] = pair;
    else jar.push(pair);
  }
}

async function api(path: string, init?: RequestInit) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookieHeader(),
      ...(init?.headers || {}),
    },
    redirect: 'manual',
  });
  storeCookies(res);
  const text = await res.text();
  try {
    return { status: res.status, json: JSON.parse(text) };
  } catch {
    return { status: res.status, json: { success: false, error: text.slice(0, 200) } };
  }
}

async function main() {
  // 1. Login via NextAuth credentials flow
  const csrfRes = await fetch(BASE + '/api/auth/csrf');
  storeCookies(csrfRes);
  const csrf = (await csrfRes.json()).csrfToken;
  const loginRes = await fetch(BASE + '/api/auth/callback/credentials', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: cookieHeader(),
    },
    body: new URLSearchParams({
      csrfToken: csrf,
      email: 'reinernuevas.work@gmail.com',
      password: 'ReinNuev060626',
      json: 'true',
    }),
    redirect: 'manual',
  });
  storeCookies(loginRes);
  console.log('login:', loginRes.status);

  // 2. Create organization (SUPER_ADMIN)
  const org = await api('/api/organizations', {
    method: 'POST',
    body: JSON.stringify({ name: 'CSOA Main Org', description: 'Verification org' }),
  });
  console.log('create org:', org.status, org.json.data?.id || org.json.error);
  const orgId = org.json.data?.id;

  // 3. Create event
  const event = await api('/api/events', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Verification Event',
      organizationId: orgId,
      startDate: '2026-12-29',
      status: 'ACTIVE',
      location: 'Umak',
    }),
  });
  console.log('create event:', event.status, event.json.data?.id || event.json.error);
  const eventId = event.json.data?.id;

  // 4. Register device (audit CREATE)
  const device = await api('/api/devices', {
    method: 'POST',
    body: JSON.stringify({
      eventId,
      name: 'Booth 1 Main',
      type: 'PHOTOBOOTH',
      status: 'OFFLINE',
      ipAddress: '192.168.1.50',
      firmware: 'v2.1.0',
    }),
  });
  console.log('create device:', device.status, device.json.data?.id || device.json.error);
  const deviceId = device.json.data?.id;

  // 5. Edit device (audit UPDATE with changed fields)
  const edit = await api(`/api/devices/${deviceId}`, {
    method: 'PUT',
    body: JSON.stringify({ status: 'ONLINE', firmware: 'v2.2.0', name: 'Booth 1 Main Renamed' }),
  });
  console.log('edit device:', edit.status, edit.json.data?.connectionState, edit.json.error || '');

  // 6. Heartbeat (BUSY)
  const hb = await api('/api/devices/heartbeat', {
    method: 'POST',
    body: JSON.stringify({ deviceId, status: 'BUSY' }),
  });
  console.log('heartbeat:', hb.status, JSON.stringify(hb.json.data) || hb.json.error);

  // 7. Device detail (derived connection state)
  const detail = await api(`/api/devices/${deviceId}`);
  console.log(
    'device detail:',
    detail.status,
    'connectionState =',
    detail.json.data?.connectionState,
    'status =',
    detail.json.data?.status,
    'lastHeartbeat =',
    detail.json.data?.lastHeartbeat
  );

  // 8. Queue add (audit QUEUE_ADD) + call-next (QUEUE_CALLED)
  const q = await api('/api/queue', {
    method: 'POST',
    body: JSON.stringify({ eventId, name: 'Juan Dela Cruz', email: 'juan@test.com' }),
  });
  console.log('queue add:', q.status, q.json.data?.id || q.json.error);
  const callNext = await api('/api/queue/call-next', {
    method: 'POST',
    body: JSON.stringify({ eventId }),
  });
  console.log('call-next:', callNext.status, callNext.json.data?.status || callNext.json.error);

  // 9. Register a user (audit CREATE User)
  const user = await api('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: 'facilitator@test.com',
      password: 'TestPass123!',
      name: 'Test Facilitator',
      role: 'FACILITATOR',
      organizationId: orgId,
    }),
  });
  console.log('register user:', user.status, user.json.data?.id || user.json.error);

  // 10. Audit trail check
  await new Promise((r) => setTimeout(r, 800));
  const audit = await api('/api/audit?page=1&limit=20');
  console.log('\n=== AUDIT TRAIL ===');
  for (const item of audit.json.data ?? []) {
    console.log(
      `- [${item.action}] ${item.entityType} | org="${item.organizationName}" event="${item.eventName}" | by=${item.performedByName} (${item.performedByRole})`
    );
    if (item.details && item.action === 'UPDATE') {
      console.log(`    changed: ${item.details.slice(0, 180)}`);
    }
  }
  console.log('total audit rows:', audit.json.meta?.total);

  // 11. Devices list with connection state
  const devices = await api('/api/devices?page=1&limit=10');
  console.log('\n=== DEVICES ===');
  for (const d of devices.json.data ?? []) {
    console.log(`- ${d.name} | status=${d.status} | connection=${d.connectionState} | event=${d.event?.name}`);
  }
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
