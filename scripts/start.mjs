// `npm start`
//   development (default): applies DB migrations, then API (:3000) + web panel (:5173) with live reload.
//   Ctrl+C stops both.
//   production (NODE_ENV=production, or `npm run start:prod`): applies DB migrations, then runs the
//   built API, which also serves the built web panel — one process, one URL. Run `npm run build` first.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const production = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');

if (production) {
  // Restart deployments often have source pulled but old dist outputs. Build before start.
  const build = spawnSync('npm run build', { stdio: 'inherit', shell: true });
  if (build.status !== 0) process.exit(build.status ?? 1);

  for (const file of [
    'apps/api/dist/main.js',
    'apps/api/dist/migrate.js',
    'apps/web/dist/index.html',
  ]) {
    if (!existsSync(file)) {
      console.error(`Missing ${file}. Run "npm run build" first.`);
      process.exit(1);
    }
  }
  const node = (file) => ['--env-file-if-exists=.env', file];
  const env = { ...process.env, NODE_ENV: 'production' };
  const migrate = spawnSync(process.execPath, node('apps/api/dist/migrate.js'), {
    stdio: 'inherit',
    env,
  });
  if (migrate.status !== 0) process.exit(migrate.status ?? 1);
  // Supervisor: if the API ever crashes, start it again (at most 5 times in 5 minutes, then give up so
  // the host's own restart policy and alerts take over).
  let server;
  let stopping = false;
  const crashes = [];
  const run = () => {
    server = spawn(process.execPath, node('apps/api/dist/main.js'), { stdio: 'inherit', env });
    server.on('exit', (code) => {
      if (stopping || code === 0) process.exit(code ?? 0);
      const now = Date.now();
      crashes.push(now);
      while (crashes.length && now - crashes[0] > 5 * 60_000) crashes.shift();
      if (crashes.length > 5) {
        console.error('API keeps crashing; giving up.');
        process.exit(code ?? 1);
      }
      console.error(`API exited with code ${code}; restarting in 3s`);
      setTimeout(run, 3_000);
    });
  };
  run();
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      stopping = true;
      server.kill(signal);
    });
  }
} else {
  // Keep the database in step with the code (already-applied migrations are skipped).
  const migrate = spawnSync('npm run db:migrate', { stdio: 'inherit', shell: true });
  if (migrate.status !== 0) {
    console.error('Database migration failed. Check DATABASE_URL in .env and try again.');
    process.exit(migrate.status ?? 1);
  }
  const children = ['dev:api', 'dev:web'].map((script) =>
    spawn('npm', ['run', script], { stdio: 'inherit', shell: true }),
  );
  let stopping = false;
  const stop = (code = 0) => {
    if (stopping) return;
    stopping = true;
    for (const child of children) child.kill();
    process.exit(code);
  };
  for (const child of children) child.on('exit', (code) => stop(code ?? 0));
  process.on('SIGINT', () => stop());
  process.on('SIGTERM', () => stop());
}
