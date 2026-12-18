import * as Fs from 'fs';
import * as Os from 'os';
import * as Path from 'path';

/**
 * Where Chrome tarballs are downloaded from (see installChrome's getDownloadRequest for the order).
 *
 * - CHROME_VERSIONS_DOWNLOAD_URL: base url of a mirror. Files are fetched from
 *   `<url>/<fullVersion>/chrome_<fullVersion>_<os>.tar.gz` without authentication.
 * - CHROME_BUILDS_IMAGE: the container registry repository holding the builds, one tag
 *   `<fullVersion>-<os>` each. Defaults to ghcr.io/stag-org/chrome-builds (lib/registry.ts).
 * - CHROME_VERSIONS_REPO: `owner/repo` of a GitHub repository whose releases hold the
 *   tarballs. Defaults to Stag-Org/chrome-versions-private, the archived repository that holds
 *   the builds released up to December 2026.
 * - CHROME_BUILDS_SOURCE: `registry` or `releases` to use only that source. By default the
 *   registry is tried first and releases second.
 * - CHROME_VERSIONS_TOKEN (or GITHUB_PACKAGES_TOKEN, GITHUB_TOKEN, GH_TOKEN, NODE_AUTH_TOKEN, or the
 *   `//npm.pkg.github.com/:_authToken` in an .npmrc): reads the private registry (a classic token
 *   with read:packages) and fetches release assets through the GitHub API.
 */
export const defaultRepo = 'Stag-Org/chrome-versions-private';

export function getRepo(): string {
  return process.env.CHROME_VERSIONS_REPO || defaultRepo;
}

export function getMirrorUrl(): string | undefined {
  const url = process.env.CHROME_VERSIONS_DOWNLOAD_URL;
  if (!url) return undefined;
  return url.replace(/\/+$/, '');
}

export function getPublicDownloadUrl(fullVersion: string, filename: string): string {
  const base = getMirrorUrl() ?? `https://github.com/${getRepo()}/releases/download`;
  return `${base}/${fullVersion}/${filename}`;
}

export type IDownloadSourceMode = 'auto' | 'registry' | 'releases';

export function getDownloadSourceMode(): IDownloadSourceMode {
  const mode = (process.env.CHROME_BUILDS_SOURCE || 'auto').toLowerCase();
  if (mode === 'registry' || mode === 'releases' || mode === 'auto') return mode;
  throw new Error(`CHROME_BUILDS_SOURCE must be registry, releases or auto, not "${mode}"`);
}

export function getGithubToken(): string | undefined {
  for (const key of [
    'CHROME_VERSIONS_TOKEN',
    'GITHUB_PACKAGES_TOKEN',
    'GITHUB_TOKEN',
    'GH_TOKEN',
    'NODE_AUTH_TOKEN',
  ]) {
    if (process.env[key]) return process.env[key];
  }
  return getTokenFromNpmrc();
}

function getTokenFromNpmrc(): string | undefined {
  const dirs = [process.env.INIT_CWD, process.cwd(), Os.homedir()].filter(Boolean);
  const files = dirs.map(x => Path.join(x, '.npmrc'));
  if (process.env.NPM_CONFIG_USERCONFIG) files.push(process.env.NPM_CONFIG_USERCONFIG);
  if (process.env.npm_config_userconfig) files.push(process.env.npm_config_userconfig);

  for (const file of files) {
    let contents: string;
    try {
      contents = Fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const match = contents.match(/^\s*\/\/npm\.pkg\.github\.com\/:_authToken\s*=\s*(\S+)\s*$/m);
    if (!match) continue;
    const token = match[1]
      .replace(/^["']|["']$/g, '')
      .replace(/\$\{([^}]+)\}/g, (_, name) => process.env[name] ?? '');
    if (token) return token;
  }
  return undefined;
}
