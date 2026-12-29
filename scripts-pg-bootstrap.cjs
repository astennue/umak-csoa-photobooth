// Bootstrap embedded Postgres (port 5433) for local verification.
// Matches the known-good local stack: postgres:localpass@localhost:5433/photobooth
const fs = require('fs');
const EmbeddedPostgres = require('embedded-postgres').default;

async function main() {
  const dataDir = '/home/z/my-project/pgdata';
  const alreadyInit = fs.existsSync(`${dataDir}/PG_VERSION`);

  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'localpass',
    port: 5433,
    persistent: true,
  });

  if (!alreadyInit) {
    await pg.initialise();
    console.log('[pg] initialised data dir');
  } else {
    console.log('[pg] data dir already initialised — skipping initdb');
  }

  await pg.start();
  console.log('[pg] started on port 5433');

  try {
    await pg.createDatabase('photobooth');
    console.log('[pg] created database photobooth');
  } catch (e) {
    console.log('[pg] database photobooth exists:', String(e.message).slice(0, 120));
  }

  console.log('[pg] ready — keeping process alive');
  setInterval(() => {}, 60_000);
}

main().catch((e) => {
  console.error('[pg] fatal:', e.message);
  process.exit(1);
});
