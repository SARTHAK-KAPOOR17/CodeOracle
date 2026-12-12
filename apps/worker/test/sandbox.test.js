import { describe, expect, it, vi } from 'vitest';
import { createSandboxRunner, isSafeRepoPath, logTail } from '../src/sandbox/runner.js';
import { readTarFile, tarFile } from '../src/sandbox/tar.js';

/**
 * Fake dockerode. Each created container takes the next scripted behaviour:
 *   { exit: n } | { hang: true } | { throwOnStart: Error }, plus optional logs.
 */
function fakeDocker(script, { patched = 'fixed\n', imageMissing = false } = {}) {
  const state = { created: [], removed: [], volumes: [], removedVolumes: [], pulled: [] };
  const docker = {
    state,
    modem: { followProgress: (_stream, cb) => cb(null) },
    getImage: () => ({
      inspect: async () => {
        if (imageMissing) throw Object.assign(new Error('no such image'), { statusCode: 404 });
        return {};
      },
    }),
    pull: async (image) => {
      state.pulled.push(image);
      return {};
    },
    createVolume: async (spec) => {
      state.volumes.push(spec.Name);
      return { name: spec.Name };
    },
    getVolume: (name) => ({ remove: async () => state.removedVolumes.push(name) }),
    createContainer: async (spec) => {
      const behaviour = script[state.created.length] ?? { exit: 0 };
      let release;
      const container = {
        spec,
        archives: [],
        putArchive: async (buf, opts) => container.archives.push({ buf, opts }),
        start: async () => {
          if (behaviour.throwOnStart) throw behaviour.throwOnStart;
        },
        wait: () =>
          behaviour.hang
            ? new Promise((r) => {
                release = r;
              })
            : Promise.resolve({ StatusCode: behaviour.exit }),
        kill: vi.fn(async () => release?.({ StatusCode: 137 })),
        logs: async () => Buffer.from(behaviour.logs ?? 'line\n'),
        getArchive: async () => [tarFile('cart.js', patched)],
        remove: vi.fn(async () => state.removed.push(spec.Cmd.join(' ').slice(0, 20))),
      };
      state.created.push(container);
      return container;
    },
  };
  return docker;
}

const run = (docker, opts = {}) =>
  createSandboxRunner({ docker, image: 'node:20-bookworm', testTimeoutSec: 1, ...opts }).run({
    id: 'f1',
    tarball: Buffer.from('tgz'),
    patch: '--- a/src/cart.js\n+++ b/src/cart.js\n',
    file: 'src/cart.js',
  });

describe('sandbox runner', () => {
  it('passes, returns the patched file and cleans everything up', async () => {
    const docker = fakeDocker([{ exit: 0 }, { exit: 0 }, { exit: 0, logs: 'ok 1 total\n' }]);
    const r = await run(docker);
    expect(r.status).toBe('passed');
    expect(r.patchedContent.toString()).toBe('fixed\n');
    expect(r.logTail).toBe('ok 1 total');
    expect(docker.state.created).toHaveLength(3);
    expect(docker.state.removed).toHaveLength(3);
    expect(docker.state.removedVolumes).toEqual(['faultline-fix-f1']);
  });

  it('runs tests with no network, limits, non-root and a read-only root', async () => {
    const docker = fakeDocker([{ exit: 0 }, { exit: 0 }, { exit: 0 }]);
    await run(docker);
    const [prep, install, test] = docker.state.created.map((c) => c.spec);
    expect(test.Cmd).toEqual(['npm', 'test']);
    expect(test.User).toBe('1000:1000');
    expect(test.HostConfig).toMatchObject({
      NetworkMode: 'none',
      Memory: 512 * 1024 * 1024,
      MemorySwap: 512 * 1024 * 1024,
      NanoCpus: 1e9,
      PidsLimit: 256,
      CapDrop: ['ALL'],
      CapAdd: [],
      SecurityOpt: ['no-new-privileges'],
      ReadonlyRootfs: true,
      Binds: ['faultline-fix-f1:/work'],
    });
    expect(install.HostConfig.NetworkMode).toBe('bridge'); // npm ci needs the registry
    expect(install.User).toBe('1000:1000');
    expect(install.Cmd[2]).toContain('npm ci --ignore-scripts');
    expect(install.Cmd[2]).toContain('git apply --check /work/fix.patch');
    expect(prep.HostConfig.NetworkMode).toBe('none');
    expect(prep.HostConfig.CapAdd).toEqual(['CHOWN', 'DAC_OVERRIDE', 'FOWNER']);
    // The repository and the patch go in through the archive API; no token anywhere.
    const archives = docker.state.created[0].archives.map((a) => a.opts.path);
    expect(archives).toEqual(['/work', '/work']);
    const everything = JSON.stringify(docker.state.created.map((c) => c.spec));
    expect(everything).not.toMatch(/token|ghs_/i);
  });

  it('reports failing tests with the log tail and no patched content', async () => {
    const logs = `${Array.from({ length: 150 }, (_, i) => `l${i}`).join('\n')}\n\x1b[31mnot ok 1\x1b[0m\n`;
    const docker = fakeDocker([{ exit: 0 }, { exit: 0 }, { exit: 1, logs }]);
    const r = await run(docker);
    expect(r).toMatchObject({ status: 'failed', exitCode: 1, reason: 'tests failed (exit 1)' });
    expect(r.patchedContent).toBeUndefined();
    expect(r.logTail.split('\n')).toHaveLength(100);
    expect(r.logTail.endsWith('not ok 1')).toBe(true); // ANSI colours stripped
  });

  it('kills tests that run past the timeout', async () => {
    const docker = fakeDocker([{ exit: 0 }, { exit: 0 }, { hang: true }]);
    const r = await run(docker, { testTimeoutSec: 0.05 });
    expect(r).toMatchObject({ status: 'timeout', reason: 'tests timed out after 0.05s' });
    expect(docker.state.created[2].kill).toHaveBeenCalled();
    expect(docker.state.removed).toHaveLength(3);
    expect(docker.state.removedVolumes).toHaveLength(1);
  });

  it.each([
    [10, 'patch_failed', 'the patch does not apply'],
    [11, 'no_tests', 'no tests'],
    [12, 'install_failed', 'dependency install failed'],
  ])('install exit %i -> %s without running tests', async (exit, status, reason) => {
    const docker = fakeDocker([{ exit: 0 }, { exit }]);
    const r = await run(docker);
    expect(r).toMatchObject({ status, reason });
    expect(docker.state.created).toHaveLength(2);
    expect(docker.state.removedVolumes).toHaveLength(1);
  });

  it('cleans up containers and the volume even when Docker throws', async () => {
    const docker = fakeDocker([{ exit: 0 }, { throwOnStart: new Error('daemon gone') }]);
    await expect(run(docker)).rejects.toThrow('daemon gone');
    expect(docker.state.removed).toHaveLength(2);
    expect(docker.state.removedVolumes).toEqual(['faultline-fix-f1']);
  });

  it('pulls the image when it is missing', async () => {
    const docker = fakeDocker([{ exit: 0 }, { exit: 0 }, { exit: 0 }], { imageMissing: true });
    await run(docker);
    expect(docker.state.pulled).toEqual(['node:20-bookworm']);
  });

  it('refuses a patched path that is a symlink', async () => {
    const docker = fakeDocker([{ exit: 0 }, { exit: 0 }]);
    const original = docker.createContainer;
    docker.createContainer = async (spec) => {
      const c = await original(spec);
      const link = tarFile('cart.js', '');
      link.write('2', 156, 1, 'ascii'); // typeflag symlink
      c.getArchive = async () => [link];
      return c;
    };
    await expect(run(docker)).rejects.toThrow('not a regular file');
    expect(docker.state.removedVolumes).toHaveLength(1);
  });
});

describe('tar helpers and log tail', () => {
  it('round-trips one file and enforces the size limit', () => {
    const tar = tarFile('fix.patch', 'diff\n');
    expect(tar.length % 512).toBe(0);
    expect(readTarFile(tar, 100).toString()).toBe('diff\n');
    expect(() => readTarFile(tar, 2)).toThrow('file too large');
  });

  it('accepts only paths inside the checkout and never CI files', () => {
    expect(isSafeRepoPath('src/cart.js')).toBe(true);
    for (const bad of [
      '../etc/passwd',
      '/etc/passwd',
      'src/../../x',
      'src//x.js',
      './x.js',
      '.git/config',
      'sub/.GIT/hooks/pre-commit',
      '.github/workflows/ci.yml',
      'a\\b.js',
      'a\nb.js',
      '',
    ]) {
      expect(isSafeRepoPath(bad), bad).toBe(false);
    }
  });

  it('refuses an unsafe path before touching Docker', async () => {
    const docker = fakeDocker([]);
    const runner = createSandboxRunner({ docker, image: 'node:20-bookworm', testTimeoutSec: 1 });
    await expect(
      runner.run({ id: 'f1', tarball: Buffer.from(''), patch: '', file: '../x' }),
    ).rejects.toThrow('unsafe file path');
    expect(docker.state.created).toHaveLength(0);
  });

  it('strips control characters', () => {
    expect(logTail('a\r\nb\x07c\x1b[1mbold\x1b[0m')).toBe('a\nbcbold');
  });
});
