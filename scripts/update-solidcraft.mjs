// Moves the CAD editor's engine to a newer SolidCraft release.
//   node scripts/update-solidcraft.mjs --check     only says whether a newer release exists
//   node scripts/update-solidcraft.mjs             bump to the newest release, build, run the contract
//   node scripts/update-solidcraft.mjs v0.60.0     bump to that tag
// Nothing is committed: read the contract output, try the app, then commit Cargo.toml,
// Cargo.lock and rust-toolchain.toml together (UPSTREAM.md).
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const REPO = 'https://github.com/tangency-labs/solidcraft';
const RAW = 'https://raw.githubusercontent.com/tangency-labs/solidcraft';
const engineDir = fileURLToPath(new URL('../cad/engine/', import.meta.url));
const cargoPath = `${engineDir}Cargo.toml`;
const toolchainPath = `${engineDir}rust-toolchain.toml`;

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const semver = tag => tag.slice(1).split('.').map(Number);
const newer = (a, b) => { const [x, y] = [semver(a), semver(b)]; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const wanted = args.find(a => /^v\d+\.\d+\.\d+$/.test(a));

const cargo = await readFile(cargoPath, 'utf8');
const current = cargo.match(/solidcraft-engine = .*tag = "(v[^"]+)"/)[1];
const tags = execFileSync('git', ['ls-remote', '--tags', '--refs', REPO], { encoding: 'utf8' })
  .split('\n').map(line => line.split('refs/tags/')[1]).filter(tag => /^v\d+\.\d+\.\d+$/.test(tag ?? ''));
const latest = tags.reduce((best, tag) => (newer(tag, best) ? tag : best), current);
const target = wanted ?? latest;

console.log(`SolidCraft: pinned ${current}, newest release ${latest}${wanted ? `, asked for ${wanted}` : ''}.`);
if (checkOnly) process.exit(newer(latest, current) ? 10 : 0);
if (target === current) { console.log('Nothing to do.'); process.exit(0); }
if (!tags.includes(target)) throw new Error(`${target} is not a SolidCraft release tag`);

// 1. The same Rust as that release.
const upstreamToolchain = await (await fetch(`${RAW}/${target}/rust-toolchain.toml`)).text();
const channel = upstreamToolchain.match(/channel = "([^"]+)"/)?.[1];
if (channel) {
  const ours = await readFile(toolchainPath, 'utf8');
  await writeFile(toolchainPath, ours.replace(/channel = "[^"]+"/, `channel = "${channel}"`));
  console.log(`Rust toolchain: ${channel}`);
}

// 2. Every SolidCraft dependency to the new tag, and the lock to match.
await writeFile(cargoPath, cargo.replaceAll(`tag = "${current}"`, `tag = "${target}"`));
run('cargo', ['update', '-p', 'solidcraft-engine', '-p', 'solidcraft-doc', '-p', 'solidcraft-io', '-p', 'solidcraft-geom'], { cwd: engineDir });

// 3. Build and check the contract. A failure leaves the bump in place for a person to look at.
run('bash', ['build.sh'], { cwd: engineDir });
run('node', ['--test', 'contract.test.mjs'], { cwd: engineDir });
console.log(`\nSolidCraft ${current} → ${target}: built and the contract passes. Try the app (npm run cad:dev), then commit cad/engine.`);
