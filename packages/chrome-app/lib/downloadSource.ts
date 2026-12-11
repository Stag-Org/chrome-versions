import * as Fs from 'fs';
import * as Os from 'os';
import * as Path from 'path';

/**
 * Where Chrome release tarballs are downloaded from.
 *
 * - CHROME_VERSIONS_DOWNLOAD_URL: base url of a mirror. Files are fetched from
 *   `<url>/<fullVersion>/chrome_<fullVersion>_<os>.tar.gz` without authentication.
 * - CHROME_VERSIONS_REPO: `owner/repo` of a GitHub repository whose releases hold the
 *   tarballs. Defaults to Stag-Org/chrome-versions.
 * - CHROME_VERSIONS_TOKEN (or GITHUB_TOKEN, GH_TOKEN, NODE_AUTH_TOKEN, or the
 *   `//npm.pkg.github.com/:_authToken` in an .npmrc): when set, assets are fetched through the
 *   GitHub API, which is required for a private repository.
 */
export const defaultRepo = 'Stag-Org/chrome-versions';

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

export function getGithubToken(): string | undefined {
  for (const key of ['CHROME_VERSIONS_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN', 'NODE_AUTH_TOKEN']) {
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
