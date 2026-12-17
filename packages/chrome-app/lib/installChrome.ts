import ProgressBar from 'progress';
import { createHash } from 'crypto';
import { createGunzip } from 'zlib';
import * as Tar from 'tar';
import * as Fs from 'fs';
import { existsSync } from 'fs';
import ChromeApp from '../index';
import {
  getDownloadSourceMode,
  getGithubToken,
  getMirrorUrl,
  getPublicDownloadUrl,
  getRepo,
} from './downloadSource';
import { httpGet, httpGetText } from './http';
import { getRegistryBlob, getRegistryImage, getRegistryTag } from './registry';

const skipDownloadEnvVar = 'HERO_SKIP_CHROME_DOWNLOAD';

export async function installChrome(chromeApp: ChromeApp) {
  if (shouldSkipDownload()) return;

  const fullVersion = chromeApp.fullVersion;

  // Do nothing if the revision is already downloaded.
  if (chromeApp.isInstalled) {
    npmlog(`Chrome ${fullVersion} is already installed; skipping download.`);
    return;
  }

  try {
    const osPlatformName = chromeApp.osPlatformName;
    const downloadFilename = `chrome_${fullVersion}_${osPlatformName}.tar.gz`;

    const { url, headers, digest, source } = await getDownloadRequest(
      fullVersion,
      downloadFilename,
      osPlatformName,
    );
    npmlog(`Downloading Chrome ${fullVersion} from ${source}.`);

    const cwd = chromeApp.workingDir;
    if (!existsSync(cwd)) Fs.mkdirSync(cwd, { recursive: true });
    try {
      await downloadFile(chromeApp.fullVersion, url, cwd, headers, digest);
    } catch (error) {
      // don't leave a partly extracted (or unverified) Chrome that would look installed
      await Fs.promises.rm(chromeApp.versionDir, { recursive: true, force: true }).catch(() => null);
      throw error;
    }
    await Fs.promises.chmod(chromeApp.executablePath, 0o755);
    if (chromeApp.symlinkVersionDir) {
      await Fs.promises.symlink(chromeApp.versionDir, chromeApp.symlinkVersionDir, 'dir');
    }

    // don't blow up during install process if host requirements can't be met
    await chromeApp.validateHostRequirements().catch(err => npmlog(err.toString()));

    npmlog(`Chrome (${fullVersion}) downloaded to ${chromeApp.executablePath}`);
  } catch (error) {
    console.error(
      `ERROR: Failed to set up Chrome ${fullVersion}! Set "${skipDownloadEnvVar}" env variable to skip download.`,
    );
    console.error(error);
    process.exit(1);
  }
}

export interface IDownloadRequest {
  url: string;
  headers?: Record<string, string>;
  // sha256:<hex> of the tarball, when the source records one (the registry does)
  digest?: string;
  // where it comes from, for log messages (never includes a token)
  source: string;
}

/**
 * Where to download a Chrome build from, in this order:
 * 1. CHROME_VERSIONS_DOWNLOAD_URL, a mirror, if set.
 * 2. The container registry (CHROME_BUILDS_IMAGE, default ghcr.io/stag-org/chrome-builds).
 * 3. Release assets of CHROME_VERSIONS_REPO, while builds are moving to the registry.
 * CHROME_BUILDS_SOURCE=registry or =releases uses only that one.
 */
export async function getDownloadRequest(
  fullVersion: string,
  downloadFilename: string,
  osPlatformName?: string,
): Promise<IDownloadRequest> {
  if (getMirrorUrl()) {
    const url = getPublicDownloadUrl(fullVersion, downloadFilename);
    return { url, source: url };
  }

  const token = getGithubToken();
  const mode = getDownloadSourceMode();
  if (mode !== 'releases') {
    const image = getRegistryImage();
    const os = osPlatformName ?? downloadFilename.replace(/^chrome_[^_]+_(.+)\.tar\.gz$/, '$1');
    const tag = getRegistryTag(fullVersion, os);
    try {
      const blob = await getRegistryBlob(image, tag, downloadFilename, token);
      return { url: blob.url, headers: blob.headers, digest: blob.digest, source: `${image}:${tag}` };
    } catch (error) {
      if (mode === 'registry') throw error;
      npmlog(
        `Chrome ${fullVersion} not downloadable from ${image}:${tag} (${error.message}); ` +
          `trying ${getRepo()} releases.`,
      );
    }
  }

  if (!token) {
    const url = getPublicDownloadUrl(fullVersion, downloadFilename);
    return { url, source: url };
  }

  // Release assets in a private repository can only be downloaded through the API.
  const apiHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'stag-org-chrome-app',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const apiBase = (process.env.CHROME_VERSIONS_API_URL || 'https://api.github.com').replace(
    /\/+$/,
    '',
  );
  const releaseUrl = `${apiBase}/repos/${getRepo()}/releases/tags/${fullVersion}`;
  const release = await getJson(releaseUrl, apiHeaders);
  const asset = release.assets?.find(x => x.name === downloadFilename);
  if (!asset) {
    let message = `Release ${fullVersion} in ${getRepo()} has no asset ${downloadFilename}`;
    if (downloadFilename.endsWith('_linux_arm64.tar.gz')) {
      message += '. Google has only published arm64 Linux Chrome since Chrome 156.';
    }
    throw new Error(message);
  }
  return {
    url: asset.url,
    headers: { ...apiHeaders, Accept: 'application/octet-stream' },
    source: `${getRepo()} release ${fullVersion}`,
  };
}

async function getJson(url: string, headers: Record<string, string>): Promise<any> {
  const response = await httpGetText(url, headers);
  if (response.statusCode !== 200) {
    throw new Error(
      `GitHub API returned ${response.statusCode} for ${url}. Check that your token can read ${getRepo()}. ${response.body}`,
    );
  }
  return JSON.parse(response.body);
}

function downloadFile(
  fullVersion: string,
  url: string,
  cwd: string,
  headers?: Record<string, string>,
  digest?: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = httpGet(url, response => {
      if (response.statusCode !== 200) {
        let message = `Download failed: server returned code ${response.statusCode}. URL: ${url}`;
        if (response.statusCode === 404 && url.includes('_linux_arm64.tar.gz')) {
          message += `. Google has only published arm64 Linux Chrome since Chrome 156.`;
        }
        if (response.statusCode === 404 && !headers?.Authorization) {
          message += `. If ${getRepo()} is private, set CHROME_VERSIONS_TOKEN (or GITHUB_TOKEN) to a token that can read it.`;
        }
        const error = new Error(message);
        // consume response data to free up memory
        response.resume();
        reject(error);
        return;
      }

      const [algorithm, expectedHex] = (digest ?? '').split(':');
      const hash = algorithm === 'sha256' && expectedHex ? createHash('sha256') : undefined;
      if (hash) response.on('data', chunk => hash.update(chunk));

      response
        .pipe(createGunzip())
        .on('error', reject)
        .pipe(
          Tar.extract({
            cwd,
          }),
        )
        .on('finish', () => {
          if (hash) {
            const actual = hash.digest('hex');
            if (actual !== expectedHex) {
              reject(
                new Error(
                  `Chrome ${fullVersion} download is corrupt: sha256 ${actual}, expected ${expectedHex}`,
                ),
              );
              return;
            }
          }
          resolve();
        })
        .on('error', reject);

      const totalBytes = parseInt(response.headers['content-length'], 10);
      const mb = totalBytes / 1e3 / 1e3;
      const mbString = `${Math.round(mb * 10) / 10} Mb`;

      const progressBar = new ProgressBar(
        `Downloading Chrome ${fullVersion} - ${mbString} [:bar] :percent :etas `,
        {
          complete: '=',
          incomplete: ' ',
          width: 20,
          total: totalBytes,
        },
      );

      let downloadedBytes = 0;
      let lastDownloadedBytes = 0;
      response.on('data', chunk => {
        downloadedBytes += Buffer.byteLength(chunk);
        progressBar.tick(downloadedBytes - lastDownloadedBytes);
        lastDownloadedBytes = downloadedBytes;
      });
    }, headers);
    request.once('error', reject);
  });
}

export function shouldSkipDownload() {
  if (getEnv(skipDownloadEnvVar)) {
    npmlog(
      `**INFO** Skipping browser download. "${skipDownloadEnvVar}" environment variable was found.`,
    );
    return true;
  }
  if (getEnv(`NPM_CONFIG_${skipDownloadEnvVar}`)) {
    npmlog(`**INFO** Skipping browser download. "${skipDownloadEnvVar}" was set in npm config.`);
    return true;
  }
  if (getEnv(`NPM_PACKAGE_CONFIG_${skipDownloadEnvVar}`)) {
    npmlog(
      `**INFO** Skipping browser download. "${skipDownloadEnvVar}" was set in project config.`,
    );
    return true;
  }

  return false;
}

function getEnv(key: string): string {
  return process.env[key] ?? process.env[key.toUpperCase()] ?? process.env[key.toUpperCase()];
}

function npmlog(toBeLogged) {
  const logLevel = process.env.npm_config_loglevel;
  const logLevelDisplay = ['silent', 'error', 'warn'].indexOf(logLevel) > -1;

  // eslint-disable-next-line no-console
  if (!logLevelDisplay) console.log(toBeLogged);
}
