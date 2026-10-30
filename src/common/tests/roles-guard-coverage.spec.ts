/**
 * ============================================================
 * Architecture test — @Roles() must always be enforced
 * ============================================================
 *
 * RolesGuard is NOT registered as a global APP_GUARD (app.module.ts
 * registers only JwtAuthGuard and ThrottlerGuard). A controller that
 * carries @Roles() without @UseGuards(RolesGuard) therefore advertises
 * a role restriction that is never applied — the route is open to every
 * authenticated user.
 *
 * SessionsController shipped exactly that bug: three @Roles(SUPER_ADMIN)
 * routes with no guard. This test fails if it happens again.
 */

import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

const SRC_ROOT = join(__dirname, '..', '..');

function listControllerFiles(dir: string): string[] {
  const found: string[] = [];

  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);

    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === 'migrations') continue;
      found.push(...listControllerFiles(full));
      continue;
    }

    if (entry.endsWith('.controller.ts') && !entry.endsWith('.spec.ts')) {
      found.push(full);
    }
  }

  return found;
}

/** Strip comments so a commented-out decorator never counts. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** Repo-relative, forward-slash path for readable failure output. */
function label(file: string): string {
  return ['src', ...relative(SRC_ROOT, file).split(sep)].join('/');
}

describe('guard coverage', () => {
  const controllers = listControllerFiles(SRC_ROOT);

  it('finds controllers to check', () => {
    expect(controllers.length).toBeGreaterThan(0);
  });

  it('every controller using @Roles() also applies RolesGuard', () => {
    const offenders = controllers
      .filter((file) => {
        const source = stripComments(readFileSync(file, 'utf8'));
        return (
          /@Roles\s*\(/.test(source) && !/@UseGuards\s*\([^)]*RolesGuard/.test(source)
        );
      })
      .map(label);

    expect(offenders).toEqual([]);
  });

  it('every controller using @Permissions() also applies PermissionsGuard', () => {
    const offenders = controllers
      .filter((file) => {
        const source = stripComments(readFileSync(file, 'utf8'));
        return (
          /@(RequirePermissions|Permissions)\s*\(/.test(source) &&
          !/@UseGuards\s*\([^)]*PermissionsGuard/.test(source)
        );
      })
      .map(label);

    expect(offenders).toEqual([]);
  });
});
