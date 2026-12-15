/**
 * Every test runner in this repository is actually RUN by CI (#469).
 *
 * ## How CI runs them
 *
 * CI's gating job runs the root `test` script (`bun run test`, the standard
 * command of oxy docs/engineering/standards.md), so a runner is run by CI when
 * the root `test` names it. This file checks both links: the gating job runs
 * the root script, and the root script names every runner, each through one
 * `bun run --filter <name> test` chained with `&&` so a failing suite fails
 * the script. Until the standard commands, it read one CI step per package.
 *
 * ## The failure this exists for
 *
 * A runner that nothing invokes is the worst of both outcomes: it looks like
 * coverage in every review and in every file listing, and it measures nothing.
 * This repository has hit the shape three times — a mechanism registered,
 * configured, even tested, with zero callers — and the reason it survives is
 * that there is nothing to go red. The test files exist, they pass when someone
 * runs them by hand, and the pipeline never mentions them.
 *
 * #469 added a runner to `packages/dashboard` and one to `packages/pos`, which
 * took the count of packages carrying a `test` script from two to four. Nothing
 * in the repository asserted that even the first two were wired up: no test and
 * no guard reads `.github/workflows/ci.yml` at all, and `AGENTS.md`'s claim that
 * "ci.yml names all 7" was already off by one with no build turning red.
 *
 * ## Why it is stated in both directions
 *
 * Forwards — a package declaring a `test` script must be named by the root
 * `test` that CI runs — is the zero-callers rule.
 *
 * Backwards — a `--filter` in it must name a package that HAS a real runner —
 * catches the case bun does not. Measured on bun 1.3.14: a filter matching no
 * workspace member, and a filter naming a package without that script, both
 * print "No packages matched the filter" and exit 1, so a plain typo fails the
 * step loudly and this assertion only restates it earlier and more legibly.
 * What bun cannot see is an invocation pointed at a package whose `test` is a
 * PLACEHOLDER: `bun run --filter @mercaria/ui test` prints "No tests specified"
 * and exits 0, so it would sit in the pipeline reading as a passing suite
 * forever while running an `echo`. That is the same "no checks
 * reported looks like success" failure the merge rules warn about, one layer
 * down, and it is the one this direction exists for.
 *
 * ## Derived, never hand-maintained
 *
 * The package set comes from reading `packages/` and every `package.json` in it.
 * A gate that skips what a hand-maintained map omits is not a gate, and finding
 * FEWER packages must never look the same as there BEING fewer — hence the
 * floors below, which are what makes a broken traversal fail instead of pass.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/** The repo root, from this file: `packages/backend/src/__tests__` is four deep. */
const REPO_ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const CI_PATH = join(REPO_ROOT, '.github', 'workflows', 'ci.yml');
const ROOT_MANIFEST_PATH = join(REPO_ROOT, 'package.json');

/**
 * The job every check below must live in.
 *
 * Named rather than inferred: a step is only gated if the JOB carrying it is the
 * one a merge waits on, and a step quietly moved into a job nothing requires
 * would otherwise still satisfy "some step runs it".
 */
const GATING_JOB = 'lint-and-test';

/** Only the shape these assertions read — not a schema for GitHub Actions. */
interface WorkflowFile {
  jobs: Record<string, { name?: string; steps: { name?: string; run?: string }[] }>;
}

interface PackageManifest {
  name?: string;
  scripts?: Record<string, string>;
}

const workflow = parse(readFileSync(CI_PATH, 'utf8')) as WorkflowFile;

function manifestsByDirectory(): Map<string, PackageManifest> {
  const found = new Map<string, PackageManifest>();
  for (const entry of readdirSync(join(REPO_ROOT, 'packages'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    found.set(
      entry.name,
      JSON.parse(readFileSync(join(REPO_ROOT, 'packages', entry.name, 'package.json'), 'utf8')),
    );
  }
  return found;
}

const manifests = manifestsByDirectory();

/** Workspace names, so a `--filter` can be checked against something real. */
const workspaceNames = new Set(
  [...manifests.values()].map((manifest) => manifest.name).filter((name) => name !== undefined),
);

/**
 * A `test` script that actually runs a framework.
 *
 * Derived from the script's CONTENT rather than from a list of package names,
 * which is what keeps the exemption below from rotting: `shared-types` and `ui`
 * carry `echo "No tests specified" && exit 0`, and the day either becomes a real
 * `vitest run` it stops matching the placeholder shape and starts being required
 * here — with no list for anyone to remember to update.
 */
const RUNS_A_FRAMEWORK = /\bvitest\b/u;

const declaresTestScript = [...manifests.entries()].filter(
  ([, manifest]) => typeof manifest.scripts?.test === 'string',
);

/** The packages that declare a real runner. */
const packagesWithTests = declaresTestScript
  .filter(([, manifest]) => RUNS_A_FRAMEWORK.test(manifest.scripts?.test ?? ''))
  .map(([directory, manifest]) => ({ directory, name: manifest.name }));

/** The packages whose `test` script is an honest placeholder. */
const placeholderPackages = declaresTestScript
  .filter(([, manifest]) => !RUNS_A_FRAMEWORK.test(manifest.scripts?.test ?? ''))
  .map(([directory]) => directory);

const gatingSteps = workflow.jobs[GATING_JOB]?.steps ?? [];

/** `bun run --filter <name> test`, as the root `test` script spells each runner. */
const FILTERED_TEST_RUN = /--filter\s+(\S+)\s+test(?=$|[\s;&|])/u;

/** A gating step running the root `test`, or `check`, which runs it. */
const RUNS_ROOT_TEST = /^bun run (?:test|check)$/u;

const rootTestScript: string =
  (JSON.parse(readFileSync(ROOT_MANIFEST_PATH, 'utf8')) as PackageManifest).scripts?.test ?? '';

/** The root `test`'s invocations, in order. Only `&&` separates them (asserted below). */
const rootTestParts = rootTestScript.split('&&').map((part) => part.trim());

const filteredTestTargets = rootTestParts
  .map((part) => FILTERED_TEST_RUN.exec(part))
  .filter((match) => match !== null)
  .map((match) => match[1]);

it('counts the main test script rather than separate browser/watch commands', () => {
  expect(FILTERED_TEST_RUN.exec('bun run --filter @mercaria/frontend test')?.[1]).toBe(
    '@mercaria/frontend',
  );
  expect(FILTERED_TEST_RUN.test('bun run --filter @mercaria/frontend test --run')).toBe(true);
  expect(FILTERED_TEST_RUN.test('bun run --filter @mercaria/frontend test:commerce-browser')).toBe(
    false,
  );
  expect(FILTERED_TEST_RUN.test('bun run --filter @mercaria/frontend test:watch')).toBe(false);
});

describe('the CI workflow is readable and non-vacuous', () => {
  it('parses, and carries the job every other assertion reads', () => {
    // Without this, a renamed job would make every check below iterate an empty
    // list and pass — the classic census that reports clean by finding nothing.
    expect(Object.keys(workflow.jobs)).toContain(GATING_JOB);
    expect(gatingSteps.length).toBeGreaterThan(10);
  });

  it('finds the workspace packages on disk', () => {
    // Floors, not equalities: a package may be added without touching this file.
    expect(manifests.size).toBeGreaterThanOrEqual(6);
    expect(workspaceNames.size).toBe(manifests.size);
  });

  it('finds every package that declares a runner', () => {
    // Four today: backend, frontend, dashboard, pos. A floor of four is what
    // stops a traversal that silently found none from reading as compliance.
    expect(packagesWithTests.length).toBeGreaterThanOrEqual(4);
    expect(packagesWithTests.map((pkg) => pkg.directory).sort()).toEqual(
      expect.arrayContaining(['backend', 'dashboard', 'frontend', 'pos']),
    );
  });

  it('finds the root test invocations that run them', () => {
    expect(filteredTestTargets.length).toBeGreaterThanOrEqual(4);
  });
});

describe('the gating job runs the root test script, and that script fails on any failure', () => {
  it('has a step running `bun run test` (or `bun run check`)', () => {
    expect(gatingSteps.filter((step) => RUNS_ROOT_TEST.test((step.run ?? '').trim()))).not.toEqual(
      [],
    );
  });

  it('chains its invocations with `&&` only, so a failing suite stops it', () => {
    // `;` or `||` would let a red suite be followed by a green one and the
    // script exit 0; a newline-separated script is not a package.json form.
    expect(rootTestScript).not.toMatch(/;|\|\|/u);
    expect(rootTestParts.every((part) => part.length > 0)).toBe(true);
  });

  it('names one package per filtered invocation', () => {
    // A multi-filter skips a package that lacks the script in silence.
    for (const part of rootTestParts) {
      expect(part.match(/--filter\b/gu)?.length ?? 0).toBeLessThanOrEqual(1);
    }
  });
});

describe('the placeholder test scripts are exactly the two that have no tests', () => {
  // An exemption needs its own exact-count assertion, or it is a hole that grows
  // quietly. These two exist so `bun run --filter '*' test` does not fail on a
  // package with nothing to run; neither is excused from anything else.
  it('is exactly shared-types and ui', () => {
    expect(placeholderPackages.sort()).toEqual(['shared-types', 'ui']);
  });

  it('and each of them genuinely has no test file to run', () => {
    // The half that matters. A placeholder that acquires tests is a suite
    // nothing executes, and it would look identical to this state from the
    // manifest alone.
    for (const directory of placeholderPackages) {
      const tracked = spawnSync('git', ['ls-files', '--', `packages/${directory}`], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      });
      expect(tracked.status).toBe(0);
      const files = tracked.stdout.split('\n').filter((path) => path !== '');
      expect(files.length).toBeGreaterThan(5);
      expect(files.filter((path) => /(?:^|\/)__tests__\/|\.test\.tsx?$/u.test(path))).toEqual([]);
    }
  });
});

describe('every package that declares a test script is run by CI', () => {
  it.each(packagesWithTests)('$directory is invoked by the root test script', ({ name }) => {
    expect(filteredTestTargets).toContain(name);
  });

  it('names each of them exactly once, so a duplicate cannot hide a missing one', () => {
    const counted = new Map<string, number>();
    for (const target of filteredTestTargets) {
      counted.set(target, (counted.get(target) ?? 0) + 1);
    }
    expect([...counted.entries()].filter(([, count]) => count > 1)).toEqual([]);
  });
});

describe('every root test invocation names a package that exists and has a runner', () => {
  const withRunner = new Set(packagesWithTests.map((pkg) => pkg.name));

  it.each(filteredTestTargets)('%s is a real workspace member', (target) => {
    expect(workspaceNames).toContain(target);
  });

  it.each(filteredTestTargets)('%s runs a framework, not an echo', (target) => {
    // The half bun cannot answer: a placeholder `test` script exits 0, so an
    // invocation aimed at one is a permanently green suite that runs nothing.
    expect(withRunner).toContain(target);
  });
});

describe('a client runner is a real config, not an empty script', () => {
  const CLIENT_PACKAGES = ['frontend', 'dashboard', 'pos'] as const;

  it.each(CLIENT_PACKAGES)('%s has its own vitest config', (directory) => {
    // Per-package rather than one shared config, and that is a correctness
    // property: a test importing across a package boundary compiles the imported
    // source under the IMPORTING package's `strict` setting. All three of these
    // are `strict: true`; this package is `strict: false`. Exercised from here,
    // their modules would lose every null-safety check they were written to rely
    // on, and go green having measured a laxer language (#469).
    const config = readFileSync(join(REPO_ROOT, 'packages', directory, 'vitest.config.ts'), 'utf8');
    expect(config).toContain('defineConfig');
    expect(config).toContain("include: ['lib/**/__tests__/**/*.test.ts']");
  });

  it.each(CLIENT_PACKAGES)('%s runs vitest rather than a placeholder', (directory) => {
    expect(manifests.get(directory)?.scripts?.test).toBe('vitest run');
  });
});
