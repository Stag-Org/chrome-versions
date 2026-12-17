import * as Fs from 'fs';
import * as Path from 'path';
import { createHash } from 'crypto';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import GithubReleases from './GithubReleases';
import { RegistryStore } from './BuildStore';
import { mkTempDir } from './dirUtils';
import { getRegistryBlob, getRegistryTag } from '../packages/chrome-app/lib/registry';

/**
 * One-off: copies Chrome builds from this repository's release assets into the registry
 * (BUILD_STORE's registry store), skipping builds already there. Each copy is checked by sha256
 * against the registry afterwards. MIN_MAJOR_VERSION (default 0, everything) limits it.
 *
 * Needs GH_TOKEN (reads the releases) and CHROME_BUILDS_TOKEN (writes the registry), and oras.
 */
const MIN_MAJOR = Number(process.env.MIN_MAJOR_VERSION ?? 0);
const assetPattern = /^chrome_(\d+\.\d+\.\d+\.\d+)_([a-z0-9_]+)\.tar\.gz$/;

async function main(): Promise<void> {
  const releases = new GithubReleases();
  const store = new RegistryStore();
  const all = await releases.load();
  let copied = 0;
  let skipped = 0;

  for (const release of all) {
    for (const asset of release.assets) {
      const match = asset.name.match(assetPattern);
      if (!match) continue;
      const [, version, os] = match;
      if (Number(version.split('.')[0]) < MIN_MAJOR) continue;
      if (await store.has(version, os)) {
        skipped += 1;
        continue;
      }

      const dir = mkTempDir();
      const file = Path.join(dir, asset.name);
      const hash = createHash('sha256');
      console.log('Copying %s', asset.name);
      const response = await fetch(asset.url, {
        headers: {
          Authorization: `Bearer ${process.env.GH_TOKEN}`,
          Accept: 'application/octet-stream',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
      if (!response.ok) throw new Error(`Downloading ${asset.name} returned ${response.status}`);
      const body = Readable.fromWeb(response.body as any);
      body.on('data', chunk => hash.update(chunk));
      await pipeline(body, Fs.createWriteStream(file));
      const expected = `sha256:${hash.digest('hex')}`;

      await store.upload(version, os, file);
      const blob = await getRegistryBlob(
        store.image,
        getRegistryTag(version, os),
        asset.name,
        process.env.CHROME_BUILDS_TOKEN,
      );
      if (blob.digest !== expected) {
        throw new Error(
          `${asset.name}: registry has ${blob.digest}, the release asset is ${expected}`,
        );
      }
      Fs.rmSync(dir, { recursive: true, force: true });
      copied += 1;
    }
  }
  console.log('Copied %d builds; %d were already in the registry', copied, skipped);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
