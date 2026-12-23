import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Dockerfile preinstall guard', () => {
  const dockerfile = readFileSync(join(__dirname, '..', 'Dockerfile'), 'utf8');

  it('copies the parent-workspace install guard before the first yarn install', () => {
    const firstInstall = dockerfile.indexOf('yarn install --frozen-lockfile');
    const guardCopy = dockerfile.indexOf(
      'COPY scripts/guard-parent-workspace-install.mjs ./scripts/guard-parent-workspace-install.mjs',
    );

    expect(firstInstall).toBeGreaterThan(-1);
    expect(guardCopy).toBeGreaterThan(-1);
    expect(guardCopy).toBeLessThan(firstInstall);
  });
});
