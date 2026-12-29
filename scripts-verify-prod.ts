// Production verification: audit trail + devices + heartbeat on the live app.
const BASE = 'https://umak-csoa-photobooth.vercel.app';
const jar = [];

function storeCookies(res) {
  const setCookies = res.headers.getSetCookie?.() ?? [];
  for (const c of setCookies) {
    const [pair] = c.split(';');
    const name = pair.split('=')[0];
    const idx = jar.findIndex((x) => x.startsWith(name + '='));
    if (idx >= 0) jar[idx] = pair;
    else jar.push(pair);
  }
}

async function api(path, init) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Cookie: jar.join('; '),
      ...(init?.headers || {}),
    },
    redirect: 'manual',
  });
  storeCookies(res);
  const text = await res.text();
  try {
    return { status: res.status, json: JSON.parse(text) };
  } catch {
    return { status: res.status, json: { success: false, error: text.slice(0, 150) } };
  }
}

async function main() {
  const csrfRes = await fetch(BASE + '/api/auth/csrf');
  storeCookies(csrfRes);
  const csrf = (await csrfRes.json()).csrfToken;
  const loginRes = await fetch(BASE + '/api/auth/callback/credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.join('; ') },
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

  // Pick the most recent event
  const events = await api('/api/events?limit=3&page=1');
  const event = events.json.data?.[0];
  console.log('event:', event?.name || events.json.error);

  // Register a production test device
  const device = await api('/api/devices', {
    method: 'POST',
    body: JSON.stringify({
      eventId: event.id,
      name: 'Prod Verify Booth',
      type: 'PHOTOBOOTH',
      status: 'OFFLINE',
      ipAddress: '10.0.0.9',
      firmware: 'v1.0.0-prodcheck',
    }),
  });
  console.log('create device:', device.status, device.json.data?.id || device.json.error);
  const deviceId = device.json.data?.id;

  // Heartbeat → LIVE
  const hb = await api('/api/devices/heartbeat', {
    method: 'POST',
    body: JSON.stringify({ deviceId, status: 'ONLINE' }),
  });
  console.log('heartbeat:', hb.status, JSON.stringify(hb.json.data) || hb.json.error);

  const detail = await api(`/api/devices/${deviceId}`);
  console.log('detail connectionState:', detail.json.data?.connectionState, '| status:', detail.json.data?.status);

  // Edit → audit UPDATE
  const edit = await api(`/api/devices/${deviceId}`, {
    method: 'PUT',
    body: JSON.stringify({ name: 'Prod Verify Booth 2' }),
  });
  console.log('edit:', edit.status, edit.json.data?.name || edit.json.error);

  // Read audit trail
  await new Promise((r) => setTimeout(r, 700));
  const audit = await api('/api/audit?page=1&limit=8');
  console.log('\n=== PROD AUDIT TRAIL (latest 8) ===');
  for (const item of audit.json.data ?? []) {
    console.log(
      `- [${item.action}] ${item.entityType} | org="${item.organizationName}" event="${item.eventName}" | by=${item.performedByName} (${item.performedByRole})`
    );
  }
  console.log('total audit rows:', audit.json.meta?.total);

  // Cleanup: delete the verification device (keeps prod tidy; deletion is audited)
  const del = await api(`/api/devices/${deviceId}`, { method: 'DELETE' });
  console.log('\ncleanup delete:', del.status, del.json.error || '');

  const audit2 = await api('/api/audit?page=1&limit=3');
  for (const item of audit2.json.data ?? []) {
    console.log(`- [${item.action}] ${item.entityType} "${item.details?.slice(0, 90) || ''}"`);
  }
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
