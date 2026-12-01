#!/usr/bin/env node
// Pin @mozia/js to the exact UNRELEASED candidate for development and CI (B3).
//
// Why a script and not a dependency: the RN push work depends on an @mozia/js version that is not
// published yet. We must NOT bake an unpublished version range or a machine-specific `file:` path
// into package.json — that manifest has to stay release-correct (the published semver range). So
// this builds the candidate at an EXACT, committed commit, packs it, and installs the tarball with
// `--no-save`. Nothing in package.json changes; the pin lives here, reproducible on any machine.
//
// Release order is JavaScript first, then React Native: once @mozia/js is published, bump the RN
// `dependencies["@mozia/js"]` range to the published version and delete this dev pin. See README.
//
// Source resolution (first that exists):
//   1. $MOZIA_JS_CANDIDATE — a path to a local @mozia/js checkout (fastest for local dev);
//   2. otherwise clone $MOZIA_JS_REPO (default: the public repo) at EXPECTED_SHA into a temp dir.
//
// NOT EXECUTED in the authoring phase. Run it yourself: `node scripts/use-js-candidate.mjs`.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// The exact @mozia/js candidate this RN branch was built against. Reproducible, not machine-specific.
const EXPECTED_SHA = '3d48745';
const BRANCH = 'feat/push-device-apis';
const REPO = process.env.MOZIA_JS_REPO ?? 'https://github.com/Mozia-Platform/mozia-js.git';

const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();

function resolveCandidateDir() {
  const local = process.env.MOZIA_JS_CANDIDATE;
  if (local) {
    const dir = resolve(local);
    if (!existsSync(dir)) throw new Error(`MOZIA_JS_CANDIDATE does not exist: ${dir}`);
    return { dir, cloned: false };
  }
  const dir = mkdtempSync(join(tmpdir(), 'mozia-js-candidate-'));
  console.log(`Cloning ${REPO} (${BRANCH}) into ${dir} ...`);
  run('git', ['clone', '--branch', BRANCH, '--single-branch', REPO, dir]);
  run('git', ['checkout', EXPECTED_SHA], dir);
  return { dir, cloned: true };
}

function assertSha(dir) {
  const head = run('git', ['rev-parse', 'HEAD'], dir);
  if (!head.startsWith(EXPECTED_SHA)) {
    throw new Error(`@mozia/js candidate is at ${head}, expected ${EXPECTED_SHA}. Refusing to pin a different commit.`);
  }
  console.log(`@mozia/js candidate verified at ${head}`);
}

function buildAndPack(dir) {
  console.log('Installing + building the candidate ...');
  run('npm', ['ci'], dir);
  run('npm', ['run', 'build'], dir);
  // npm pack prints the tarball filename on the last line.
  const out = run('npm', ['pack'], dir);
  const tarball = out.split('\n').pop().trim();
  const tarballPath = join(dir, tarball);
  if (!existsSync(tarballPath)) throw new Error(`Expected packed tarball not found: ${tarballPath}`);
  return tarballPath;
}

function installInto(tarballPath) {
  const rnRoot = resolve(process.cwd());
  console.log(`Installing ${tarballPath} into ${rnRoot} (--no-save) ...`);
  run('npm', ['install', tarballPath, '--no-save'], rnRoot);

  // Verify the candidate API landed (the whole point of the pin).
  const dts = resolve(rnRoot, 'node_modules/@mozia/js/dist/index.d.ts');
  if (!existsSync(dts)) throw new Error('@mozia/js dist/index.d.ts missing after install.');
  const hasApi = readdirSync(resolve(rnRoot, 'node_modules/@mozia/js/dist')).length > 0;
  if (!hasApi) throw new Error('@mozia/js dist is empty after install.');
  console.log('Pinned @mozia/js candidate installed. package.json was NOT modified.');
}

function main() {
  const { dir } = resolveCandidateDir();
  assertSha(dir);
  const tarball = buildAndPack(dir);
  installInto(tarball);
}

main();
