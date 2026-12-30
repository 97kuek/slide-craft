import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { defaultPort } from '../server/local-server.mjs';

const label = 'jp.neoai.storyboard';
const source = fileURLToPath(new URL('../../', import.meta.url));
const install = join(homedir(), '.local', 'share', 'slide-craft');
const runtime = join(install, 'runtime');
const next = join(install, 'runtime-' + randomUUID());
const previous = join(install, 'previous-' + randomUUID());
const agents = join(homedir(), 'Library', 'LaunchAgents');
const plist = join(agents, label + '.plist');
const domain = 'gui/' + process.getuid();
const url = 'http://127.0.0.1:' + defaultPort + '/';

const xml = value => String(value).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);
const text = value => '<string>' + xml(value) + '</string>';
const launchctl = (args, stdio = 'pipe') => execFileSync('/bin/launchctl', args, { stdio });
function stop() {
  try { launchctl(['bootout', domain + '/' + label], 'ignore'); } catch {}
}
async function exists(path) {
  try { await readFile(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

if (process.platform !== 'darwin') throw new Error('Macの自動起動にはmacOSが必要です。');
await mkdir(install, { recursive: true, mode: 0o700 });
await mkdir(agents, { recursive: true });
await mkdir(join(next, 'app', 'server'), { recursive: true, mode: 0o700 });
await Promise.all([
  cp(join(source, 'dist'), join(next, 'dist'), { recursive: true }),
  build({ entryPoints: [join(source, 'app', 'server', 'local-server.mjs')], outfile: join(next, 'app', 'server', 'local-server.mjs'),
    bundle: true, format: 'esm', platform: 'node', target: 'node22' }),
  cp(join(source, 'app', 'server', 'launch-local.py'), join(next, 'app', 'server', 'launch-local.py')),
  writeFile(join(next, 'package.json'), '{"type":"module"}\n'),
]);

const hadPlist = await exists(plist);
const oldPlist = hadPlist ? await readFile(plist) : null;
if (oldPlist) {
  try { await writeFile(join(install, 'original-launch-agent.plist'), oldPlist, { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
}

const projectRoot = process.env.SLIDE_CRAFT_PROJECT_ROOT;
const config = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key>${text(label)}
<key>ProgramArguments</key><array>${[
    '/usr/bin/python3', join(runtime, 'app', 'server', 'launch-local.py'), process.execPath, join(runtime, 'app', 'server', 'local-server.mjs'),
  ].map(text).join('')}</array>
${projectRoot ? '<key>EnvironmentVariables</key><dict><key>SLIDE_CRAFT_PROJECT_ROOT</key>' + text(projectRoot) + '</dict>\n' : ''}<key>StandardErrorPath</key>${text(join(install, 'launch-error.log'))}
<key>Sockets</key><dict><key>Listeners</key><dict>
<key>SockNodeName</key>${text('127.0.0.1')}
<key>SockServiceName</key>${text(defaultPort)}
<key>SockFamily</key>${text('IPv4')}
</dict></dict>
</dict></plist>\n`;

stop();
let previousRuntime = false;
let activated = false;
let installedRuntime = false;
try {
  try { await rename(runtime, previous); previousRuntime = true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await rename(next, runtime);
  installedRuntime = true;
  await writeFile(plist, config, { mode: 0o644 });
  launchctl(['bootstrap', domain, plist]);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const response = await fetch(url + 'api/health', { signal: AbortSignal.timeout(1800) });
      if (response.ok && (await response.json()).app === 'slide-craft') {
        activated = true;
        break;
      }
    } catch {}
    await wait(150);
  }
  if (!activated) throw new Error('Slide Craftの自動起動を確認できませんでした。ログ: ' + join(install, 'launch-error.log'));
} finally {
  if (activated) {
    if (previousRuntime) await rm(previous, { recursive: true, force: true });
  } else {
    stop();
    if (installedRuntime) await rm(runtime, { recursive: true, force: true });
    if (previousRuntime) await rename(previous, runtime);
    if (oldPlist) {
      await writeFile(plist, oldPlist);
      try { launchctl(['bootstrap', domain, plist]); } catch {}
    } else await rm(plist, { force: true });
  }
  await rm(next, { recursive: true, force: true });
}
console.log('Slide Craft: ' + url);
