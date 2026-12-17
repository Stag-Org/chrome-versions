import ProgressBar from 'progress';
import * as http from 'http';
import * as https from 'https';
import { getRequestOptionsWithProxy } from './proxy';
import { createGunzip } from 'zlib';
import * as Tar from 'tar';
import * as Fs from 'fs';
import { existsSync } from 'fs';
import ChromeApp from '../index';
import { getGithubToken, getMirrorUrl, getPublicDownloadUrl, getRepo } from './downloadSource';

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

    const { url, headers } = await getDownloadRequest(fullVersion, downloadFilename);
    npmlog(`Downloading Chrome ${fullVersion} from ${url}.`);

    const cwd = chromeApp.workingDir;
    if (!existsSync(cwd)) Fs.mkdirSync(cwd, { recursive: true });
    await downloadFile(chromeApp.fullVersion, url, cwd, headers);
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

export async function getDownloadRequest(
  fullVersion: string,
  downloadFilename: string,
): Promise<{ url: string; headers?: Record<string, string> }> {
  const token = getGithubToken();
  if (getMirrorUrl() || !token) {
    return { url: getPublicDownloadUrl(fullVersion, downloadFilename) };
  }

  // Release assets in a private repository can only be downloaded through the API.
  const apiHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'stag-org-chrome-app',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const apiBase = (process.env.CHROME_VERSIONS_API_URL || 'https://api.github.com').replace(/\/+$/, '');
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
  };
}

function getJson(url: string, headers: Record<string, string>): Promise<any> {
  return new Promise((resolve, reject) => {
    const request = httpGet(
      url,
      response => {
        const chunks: Buffer[] = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (response.statusCode !== 200) {
            reject(
              new Error(
                `GitHub API returned ${response.statusCode} for ${url}. Check that your token can read ${getRepo()}. ${body}`,
              ),
            );
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (error) {
            reject(error);
          }
        });
      },
      headers,
    );
    request.once('error', reject);
  });
}

function downloadFile(
  fullVersion: string,
  url: string,
  cwd: string,
  headers?: Record<string, string>,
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

      response
        .pipe(createGunzip())
        .pipe(
          Tar.extract({
            cwd,
          }),
        )
        .on('finish', resolve)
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

function httpGet(
  url: string,
  response: (x: http.IncomingMessage) => void,
  headers?: Record<string, string>,
): http.ClientRequest {
  const options = getRequestOptionsWithProxy(url);
  if (headers) options.headers = { ...(options.headers ?? {}), ...headers };
  const httpModule = url.startsWith('https:') ? https : http;

  const request = httpModule.request(options, (res: http.IncomingMessage): void => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      // Redirects from the GitHub API go to signed storage urls that reject an Authorization
      // header, so only keep headers when staying on the same host.
      const location = new URL(res.headers.location, url).href;
      const sameHost = new URL(location).host === new URL(url).host;
      httpGet(location, response, sameHost ? headers : undefined);
    } else {
      response(res);
    }
  });
  request.end();
  return request;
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
