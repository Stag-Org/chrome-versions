import * as Fs from 'fs';
import ChromeApp from '@stag-org/chrome-app';
import { execSync } from 'child_process';
import versions from '../versions.json';
import TemplatePackageJson from '../packages/_chrome-version-template/package.json';
import PublishedJson from '../npm-published-packages.json';
import PackagePatches from '../package-patches.json';
import { getBuildStore } from './BuildStore';
import ChromeAppPackageJson from '../packages/chrome-app/package.json';

// Packages go to GitHub Packages under the @stag-org scope. Ulixee's history is in
// npm-published-packages.json under @ulixee/ names and is ignored here.
const scope = '@stag-org';
const registry = 'https://npm.pkg.github.com';

const latestPackageVersion = TemplatePackageJson.version.split('.').pop();

// The last part of a major's package versions. Raising a major's entry in package-patches.json publishes
// its packages again, with what this script now writes: Chrome 158's were published before its arm64
// Linux builds were stored, so they had no linux_arm64 version.
function packagePatch(major: string): string {
  return String((PackagePatches as Record<string, number>)[major] ?? latestPackageVersion);
}

type IPlatform = typeof ChromeApp.prototype.osPlatformName;

// A package version is never republished, so wait until every OS has a build.
const REQUIRED_OSES = (process.env.REQUIRED_OSES ?? 'linux,linux_arm64,mac,mac_arm64,win32,win64')
  .split(',')
  .map(x => x.trim())
  .filter(Boolean);

const MIN_MAJOR_VERSION_TO_UPDATE = Number(process.env.MIN_MAJOR_VERSION ?? 159);
// Optional comma-separated list of Chrome majors to publish, e.g. "130,135" for mirrored older releases.
const ONLY_MAJORS = (process.env.ONLY_MAJORS ?? '')
  .split(',')
  .map(x => x.trim())
  .filter(Boolean);

// Google has no arm64 Linux Chrome before 156, so older majors are published without it.
const FIRST_LINUX_ARM64_MAJOR = 156;

function getRequiredOses(major: number): string[] {
  return REQUIRED_OSES.filter(os => os !== 'linux_arm64' || major >= FIRST_LINUX_ARM64_MAJOR);
}

function isPublished(name: string, version: string): boolean {
  try {
    const exists = execSync(`npm view ${name}@${version} version --registry=${registry}`, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return !!exists.trim();
  } catch (err) {
    const output = `${err}${err.stdout ?? ''}${err.stderr ?? ''}`;
    if (output.includes('E404') || output.includes('404')) return false;
    throw err;
  }
}

function getLatestTag(name: string): string | undefined {
  try {
    const latest = execSync(`npm view ${name} dist-tags.latest --registry=${registry}`, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return latest.trim() || undefined;
  } catch (err) {
    const output = `${err}${err.stdout ?? ''}${err.stderr ?? ''}`;
    if (output.includes('E404') || output.includes('404')) return undefined;
    throw err;
  }
}

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

function publishChromeAppIfNeeded(): void {
  const { name, version } = ChromeAppPackageJson;
  if (isPublished(name, version)) return;
  console.log('Publishing %s@%s', name, version);
  execSync(`npm publish --registry=${registry}`, {
    cwd: `${__dirname}/../packages/chrome-app`,
    stdio: 'inherit',
  });
}

async function main() {
  publishChromeAppIfNeeded();
  const store = getBuildStore();
  const versionMap: {
    [majorVersion: string]: [minor: number, patch: number, platforms: IPlatform[]][];
  } = {};
  for (const [version, platforms] of Object.entries(versions)) {
    const osList = Object.keys(platforms) as IPlatform[];
    if (!osList.length) continue;

    const [major, ...parts] = version.split('.').map(Number);
    versionMap[major] ??= [];
    versionMap[major].push([parts[1], parts[2], osList]);
    versionMap[major].sort((a, b) => {
      if (a[0] === b[0]) return a[1] - b[1];
      return a[0] - b[0];
    });
  }

  for (const [major, versions] of Object.entries(versionMap)) {
    const lastVersionByOs: Partial<Record<IPlatform, string>> = {};
    for (const [minor, patch, oses] of versions) {
      if (ONLY_MAJORS.length) {
        if (!ONLY_MAJORS.includes(major)) continue;
      } else if (parseInt(major, 10) < MIN_MAJOR_VERSION_TO_UPDATE) continue;
      // we use Chrome's version
      const version = `${minor}.${patch}.${packagePatch(major)}`;
      const name = `${scope}/chrome-${major}-0`;
      const fullVersion = `${major}.0.${minor}.${patch}`;

      for (const os of oses) {
        lastVersionByOs[os] = `${major}.0.${minor}.${patch}`;
      }

      PublishedJson[name] ??= { versions: [] };
      if (PublishedJson[name].versions.includes(version)) continue;

      // publish
      const newPackage: any = { ...TemplatePackageJson };
      newPackage.version = version;
      newPackage.name = name;
      newPackage.fullVersion = fullVersion;
      const versionOverridesByOs: Partial<Record<IPlatform, string>> = {};
      for (const [os, version] of Object.entries(lastVersionByOs)) {
        if (version !== fullVersion) versionOverridesByOs[os] = version;
      }
      newPackage.fullVersionOverridesByOs = versionOverridesByOs;
      newPackage.executablePathEnvVar = `CHROME_${major}_BIN`;
      newPackage.description = `Chrome browser executable pinned to Chrome ${major}. Package updates follow minor Chrome releases.`;
      newPackage.scripts.postinstall = 'node install.js';

      delete newPackage.private;

      const outDir = `${__dirname}/../packages/chrome-${major}-0`;
      const srcDir = `${__dirname}/../packages/_chrome-version-template`;
      if (Fs.existsSync(outDir)) Fs.rmdirSync(outDir, { recursive: true });
      Fs.mkdirSync(outDir);
      Fs.copyFileSync(`${srcDir}/index.js`, `${outDir}/index.js`);
      Fs.copyFileSync(`${srcDir}/index.d.ts`, `${outDir}/index.d.ts`);
      Fs.copyFileSync(`${srcDir}/index.d.ts.map`, `${outDir}/index.d.ts.map`);
      Fs.copyFileSync(`${srcDir}/install.js`, `${outDir}/install.js`);
      Fs.writeFileSync(`${outDir}/package.json`, JSON.stringify(newPackage, null, 2));

      if (isPublished(name, version)) {
        PublishedJson[name].versions.push(version);
        PublishedJson[name].versions.sort(versionSort);
        continue;
      }

      const missingOses = getRequiredOses(Number(major)).filter(os => !lastVersionByOs[os]);
      if (missingOses.length) {
        console.log('Not publishing %s@%s yet; no build for %s', name, version, missingOses);
        continue;
      }

      try {
        // make sure all assets exist before publishing
        let hasAllVersions = true;
        for (const [os, version] of Object.entries(lastVersionByOs)) {
          if (os === 'linux_rpm') continue;
          const downloadFilename = `chrome_${version}_${os}.tar.gz`;
          if (!(await store.has(version, os))) {
            console.warn('Chrome build not stored yet', {
              downloadFilename,
              fullVersion,
            });
            hasAllVersions = false;
            break;
          }
        }
        if (!hasAllVersions) continue;
      } catch (err) {
        console.error('ERROR checking for stored builds %s', fullVersion, err);
        continue;
      }

      // A Chrome patch can get its last OS build after a newer patch was published. npm won't
      // move "latest" back to it, so publish it under another tag.
      const latest = getLatestTag(name);
      const tag = latest && compareVersions(version, latest) < 0 ? ' --tag backfill' : '';
      execSync(`npm publish --registry=${registry}${tag}`, {
        cwd: outDir,
        stdio: 'inherit',
      });

      PublishedJson[name].versions.push(version);
      PublishedJson[name].versions.sort(versionSort);
    }
  }
  Fs.writeFileSync(
    `${__dirname}/../npm-published-packages.json`,
    JSON.stringify(PublishedJson, null, 2),
  );
}

function versionSort(a: string, b: string): number {
  const verA = parseInt(a.split('.')[1], 10);
  const verB = parseInt(b.split('.')[1], 10);
  return verA - verB;
}

main().catch(err => {
  console.log('Exception occurred', err);
  process.exit(1);
});
