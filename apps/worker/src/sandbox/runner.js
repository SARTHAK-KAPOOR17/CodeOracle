/**
 * Docker sandbox that verifies a fix by running the repository's own tests (ARCHITECTURE §3).
 *
 *   prep    (no network, root with only CHOWN/DAC_OVERRIDE/FOWNER): unpack the repository
 *           tarball and the patch into a fresh volume, hand them to uid 1000. No repo code runs.
 *   install (network on, uid 1000): `git apply --check` + `git apply`, require a real `test`
 *           script, `npm ci --ignore-scripts` (no install scripts run). INSTALL_TIMEOUT_SEC.
 *   test    (network NONE, uid 1000): `npm test` with 512 MB, 1 CPU, 256 pids, no capabilities,
 *           no-new-privileges, read-only root filesystem, SANDBOX_TIMEOUT_SEC, then killed.
 *
 * The installation token never enters a container: the worker downloads the tarball itself.
 * Containers and the volume are always removed (finally), whatever happened.
 */
import { readTarFile, tarFile } from './tar.js';

export const LOG_TAIL_LINES = 100;
const MAX_LOG_CHARS = 8000;
const MAX_PATCHED_FILE_BYTES = 200_000;
const WORK = '/work';
const SANDBOX_USER = '1000:1000';

// Exit codes of the install step's script.
const EXIT_PATCH = 10;
const EXIT_NO_TESTS = 11;
const EXIT_INSTALL = 12;

const PREP_SCRIPT = [
  'set -e',
  `src=$(find ${WORK} -mindepth 1 -maxdepth 1 -type d | head -n 1)`,
  '[ -n "$src" ]',
  `mv "$src" ${WORK}/repo`,
  `chown -R ${SANDBOX_USER} ${WORK}`,
].join('\n');

const HAS_TESTS = [
  "try { const t = (require('./package.json').scripts || {}).test || '';",
  'process.exit(!t.trim() || /no test specified/.test(t) ? 1 : 0) } catch { process.exit(1) }',
].join(' ');

const INSTALL_SCRIPT = [
  `git apply --check ${WORK}/fix.patch || exit ${EXIT_PATCH}`,
  `git apply ${WORK}/fix.patch || exit ${EXIT_PATCH}`,
  `node -e "${HAS_TESTS}" || exit ${EXIT_NO_TESTS}`,
  'if [ -f package-lock.json ] || [ -f npm-shrinkwrap.json ]; then',
  `  npm ci --ignore-scripts --no-audit --no-fund || exit ${EXIT_INSTALL}`,
  'else',
  `  npm install --ignore-scripts --no-audit --no-fund || exit ${EXIT_INSTALL}`,
  'fi',
].join('\n');

const ENV = ['HOME=/tmp', 'CI=true', 'npm_config_update_notifier=false', 'NO_COLOR=1'];

/** Settings shared by every sandbox container. */
function hardened({ memoryMb, network, user = SANDBOX_USER, caps = [] }) {
  return {
    User: user,
    HostConfig: {
      NetworkMode: network,
      Memory: memoryMb * 1024 * 1024,
      MemorySwap: memoryMb * 1024 * 1024, // no swap on top
      NanoCpus: 1e9,
      PidsLimit: 256,
      CapDrop: ['ALL'],
      CapAdd: caps,
      SecurityOpt: ['no-new-privileges'],
      ReadonlyRootfs: true,
      Tmpfs: { '/tmp': 'rw,nosuid,nodev,size=256m' },
      Init: true,
    },
  };
}

/**
 * A repository-relative path that stays inside the checkout. The analyzer checks this too;
 * the sandbox does not rely on it. Workflow files are refused: a fix must never touch CI.
 */
export function isSafeRepoPath(file) {
  if (typeof file !== 'string' || !file || file.length > 1024) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\\]/.test(file) || file.startsWith('/')) return false;
  const parts = file.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..' || p.toLowerCase() === '.git')) {
    return false;
  }
  return parts[0].toLowerCase() !== '.github';
}

/** Last lines of a log, without ANSI escapes or control characters, bounded in size. */
export function logTail(raw, lines = LOG_TAIL_LINES) {
  const text = String(raw ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/\r\n?/g, '\n')
    .trimEnd();
  const tail = text.split('\n').slice(-lines).join('\n');
  return tail.length > MAX_LOG_CHARS ? tail.slice(-MAX_LOG_CHARS) : tail;
}

async function readStream(stream, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > max) throw new Error('archive too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createSandboxRunner({
  docker,
  image,
  testTimeoutSec,
  installTimeoutSec = 120,
  log,
}) {
  async function ensureImage() {
    try {
      await docker.getImage(image).inspect();
    } catch (err) {
      if (err.statusCode !== 404) throw err;
      log?.info({ image }, 'pulling sandbox image');
      const stream = await docker.pull(image);
      await new Promise((resolve, reject) =>
        docker.modem.followProgress(stream, (e) => (e ? reject(e) : resolve())),
      );
    }
  }

  /** Start a container and wait for it; kill it after `timeoutSec`. */
  async function runToEnd(container, timeoutSec) {
    await container.start();
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutSec * 1000);
    });
    const outcome = await Promise.race([container.wait(), timeout]);
    clearTimeout(timer);
    if (outcome === 'timeout') {
      await container.kill().catch(() => {});
      return { timedOut: true, exitCode: null };
    }
    return { timedOut: false, exitCode: outcome?.StatusCode ?? null };
  }

  async function tailOf(container) {
    const raw = await container
      .logs({ stdout: true, stderr: true, tail: LOG_TAIL_LINES })
      .catch(() => '');
    return logTail(Buffer.isBuffer(raw) ? raw.toString('utf8') : raw);
  }

  /**
   * Apply `patch` to the repository in `tarball` (gzip tar as GitHub serves it), install
   * dependencies and run `npm test`.
   * @returns {{status: 'passed'|'failed'|'timeout'|'no_tests'|'patch_failed'|'install_failed'|'error',
   *            reason?: string, exitCode?: number|null, logTail: string, patchedContent?: Buffer,
   *            durationMs: number}}
   */
  async function run({ id, tarball, patch, file }) {
    if (!isSafeRepoPath(file)) throw new Error('unsafe file path');
    if (!/^[\w-]{1,64}$/.test(id)) throw new Error('invalid sandbox id');
    const started = Date.now();
    const done = (result) => ({ logTail: '', ...result, durationMs: Date.now() - started });
    const volumeName = `faultline-fix-${id}`;
    const containers = [];
    let volume;
    const create = async (spec) => {
      const c = await docker.createContainer({
        Image: image,
        WorkingDir: `${WORK}/repo`,
        Env: ENV,
        Tty: true, // one plain log stream
        Labels: { 'faultline.sandbox': id },
        ...spec,
        HostConfig: { ...spec.HostConfig, Binds: [`${volumeName}:${WORK}`] },
      });
      containers.push(c);
      return c;
    };

    try {
      await ensureImage();
      volume = await docker.createVolume({
        Name: volumeName,
        Labels: { 'faultline.sandbox': id },
      });

      const prep = await create({
        WorkingDir: WORK,
        Cmd: ['sh', '-c', PREP_SCRIPT],
        ...hardened({
          memoryMb: 256,
          network: 'none',
          user: '0:0',
          caps: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER'],
        }),
      });
      await prep.putArchive(tarball, { path: WORK });
      await prep.putArchive(tarFile('fix.patch', patch), { path: WORK });
      const unpacked = await runToEnd(prep, 120);
      if (unpacked.timedOut || unpacked.exitCode !== 0) {
        return done({ status: 'error', reason: 'could not unpack the repository' });
      }

      const install = await create({
        Cmd: ['sh', '-c', INSTALL_SCRIPT],
        ...hardened({ memoryMb: 1024, network: 'bridge' }),
      });
      const installed = await runToEnd(install, installTimeoutSec);
      if (installed.timedOut) {
        return done({
          status: 'install_failed',
          reason: `dependency install timed out after ${installTimeoutSec}s`,
          logTail: await tailOf(install),
        });
      }
      const failures = {
        [EXIT_PATCH]: ['patch_failed', 'the patch does not apply'],
        [EXIT_NO_TESTS]: ['no_tests', 'no tests'],
      };
      if (installed.exitCode !== 0) {
        const [status, reason] = failures[installed.exitCode] ?? [
          'install_failed',
          'dependency install failed',
        ];
        return done({
          status,
          reason,
          exitCode: installed.exitCode,
          logTail: await tailOf(install),
        });
      }
      // Read the patched file now: the tests below run repository code that could change it.
      const archive = await readStream(
        await install.getArchive({ path: `${WORK}/repo/${file}` }),
        MAX_PATCHED_FILE_BYTES + 4096,
      );
      const patchedContent = Buffer.from(readTarFile(archive, MAX_PATCHED_FILE_BYTES));

      const test = await create({
        Cmd: ['npm', 'test'],
        ...hardened({ memoryMb: 512, network: 'none' }),
      });
      const tested = await runToEnd(test, testTimeoutSec);
      const tail = await tailOf(test);
      if (tested.timedOut) {
        return done({
          status: 'timeout',
          reason: `tests timed out after ${testTimeoutSec}s`,
          logTail: tail,
        });
      }
      return done({
        status: tested.exitCode === 0 ? 'passed' : 'failed',
        reason: tested.exitCode === 0 ? undefined : `tests failed (exit ${tested.exitCode})`,
        exitCode: tested.exitCode,
        logTail: tail,
        patchedContent: tested.exitCode === 0 ? patchedContent : undefined,
      });
    } finally {
      for (const c of containers) {
        await c.remove({ force: true }).catch((err) => {
          log?.warn({ err: { message: err.message } }, 'could not remove sandbox container');
        });
      }
      if (volume) {
        await docker
          .getVolume(volumeName)
          .remove({ force: true })
          .catch((err) => {
            log?.warn({ err: { message: err.message } }, 'could not remove sandbox volume');
          });
      }
    }
  }

  return { run };
}
