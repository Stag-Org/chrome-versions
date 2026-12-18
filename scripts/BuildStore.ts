import * as Path from 'path';
import { execFileSync } from 'child_process';
import GithubReleases from './GithubReleases';
import { getAssetName } from './dirUtils';
import {
  chromeLayerMediaType,
  getRegistryBlob,
  getRegistryImage,
  getRegistryTag,
  parseImage,
  RegistryNotFoundError,
} from '../packages/chrome-app/lib/registry';

/**
 * Where built Chrome tarballs are kept. BUILD_STORE picks it:
 * - registry (default): tags `<version>-<os>` in CHROME_BUILDS_IMAGE (default ghcr.io/stag-org/chrome-builds),
 *   a private container registry repository. Uploads use the oras CLI and CHROME_BUILDS_TOKEN.
 * - releases: release assets of this repository, as before the move. Never in a public repository.
 * - both: each build goes to both, while installs still use chrome-app versions before 1.3.0.
 */
export interface IBuildStore {
  has(version: string, os: string): Promise<boolean>;
  upload(version: string, os: string, tarballPath: string): Promise<void>;
}

export function getBuildStore(): IBuildStore {
  const kind = (process.env.BUILD_STORE || 'registry').toLowerCase();
  if (kind === 'releases') return new ReleasesStore();
  if (kind === 'registry') return new RegistryStore();
  if (kind === 'both') return new BothStores(new ReleasesStore(), new RegistryStore());
  throw new Error(`BUILD_STORE must be releases, registry or both, not "${kind}"`);
}

export class ReleasesStore implements IBuildStore {
  private releases = new GithubReleases();

  async has(version: string, os: string): Promise<boolean> {
    const release = await this.releases.get(version);
    return !!release?.assets.some(a => a.name === getAssetName(os, version));
  }

  async upload(version: string, os: string, tarballPath: string): Promise<void> {
    let release = await this.releases.get(version);
    if (!release) {
      console.log('Creating missing Chrome Release for %s', version);
      release = await this.releases.create(version);
    }
    await this.releases.uploadAsset(release, tarballPath);
  }
}

export class RegistryStore implements IBuildStore {
  readonly image = getRegistryImage();
  private readonly token = process.env.CHROME_BUILDS_TOKEN;

  constructor() {
    if (!this.token)
      throw new Error('BUILD_STORE uses the registry, but CHROME_BUILDS_TOKEN is not set');
  }

  async has(version: string, os: string): Promise<boolean> {
    try {
      await getRegistryBlob(
        this.image,
        getRegistryTag(version, os),
        getAssetName(os, version),
        this.token,
      );
      return true;
    } catch (error) {
      if (error instanceof RegistryNotFoundError) return false;
      throw error;
    }
  }

  async upload(version: string, os: string, tarballPath: string): Promise<void> {
    const reference = `${this.image.replace(/^https?:\/\//, '')}:${getRegistryTag(version, os)}`;
    console.log('Pushing %s to %s', Path.basename(tarballPath), reference);
    // oras names the layer after the file (org.opencontainers.image.title), which chrome-app reads.
    // The token goes in on stdin, never on a command line.
    const registryHost = new URL(parseImage(this.image).origin).host;
    execFileSync(
      'oras',
      ['login', registryHost, '--username', 'chrome-builds', '--password-stdin'],
      { input: this.token, stdio: ['pipe', 'inherit', 'inherit'] },
    );
    execFileSync(
      'oras',
      [
        'push',
        reference,
        '--artifact-type',
        'application/vnd.stag-org.chrome.v1',
        `${Path.basename(tarballPath)}:${chromeLayerMediaType}`,
      ],
      { cwd: Path.dirname(tarballPath), stdio: 'inherit' },
    );
  }
}

class BothStores implements IBuildStore {
  constructor(private readonly releases: IBuildStore, private readonly registry: IBuildStore) {}

  async has(version: string, os: string): Promise<boolean> {
    return (await this.releases.has(version, os)) && (await this.registry.has(version, os));
  }

  async upload(version: string, os: string, tarballPath: string): Promise<void> {
    if (!(await this.releases.has(version, os)))
      await this.releases.upload(version, os, tarballPath);
    if (!(await this.registry.has(version, os)))
      await this.registry.upload(version, os, tarballPath);
  }
}
