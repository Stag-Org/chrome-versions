import axios from 'axios';
import * as Fs from 'fs';
import * as Path from 'path';
import versions from '../versions.json';
import { getBuildStore } from './BuildStore';
import { getAssetName, mkTempDir } from './dirUtils';

// Copies the release assets of older Chrome versions from ulixee/chrome-versions into the build store
// (scripts/BuildStore.ts: the private registry by default), so @stag-org/chrome-N-0 packages can be published for Chromes that Google no longer serves
// installers for. Run once per version; assets that already exist here are skipped.
//
//   MIRROR_VERSIONS=135.0.7049.115,135.0.7049.114 CHROME_BUILDS_TOKEN=... node ./scripts/mirrorUlixeeReleases.js
const sourceRepo = process.env.MIRROR_SOURCE_REPO ?? 'ulixee/chrome-versions';
const versionsToMirror = (process.env.MIRROR_VERSIONS ?? '')
  .split(',')
  .map(x => x.trim())
  .filter(Boolean);

async function download(url: string, filePath: string): Promise<void> {
  const response = await axios.get(url, { responseType: 'stream', maxRedirects: 5 });
  await new Promise<void>((resolve, reject) => {
    const file = Fs.createWriteStream(filePath);
    response.data.pipe(file);
    file.on('finish', resolve);
    file.on('error', reject);
    response.data.on('error', reject);
  });
}

async function main(): Promise<void> {
  if (!versionsToMirror.length)
    throw new Error('Set MIRROR_VERSIONS to a comma-separated list of versions');
  const store = getBuildStore();
  const tempDir = mkTempDir();

  for (const version of versionsToMirror) {
    const urls = versions[version] as Record<string, string> | undefined;
    if (!urls) throw new Error(`${version} is not in versions.json`);
    const oses = Object.keys(urls).filter(os => os !== 'linux_rpm');

    for (const os of oses) {
      const assetName = getAssetName(os, version);
      if (await store.has(version, os)) {
        console.log('%s already exists', assetName);
        continue;
      }
      const url = `https://github.com/${sourceRepo}/releases/download/${version}/${assetName}`;
      const filePath = Path.join(tempDir, assetName);
      console.log('Downloading %s', url);
      await download(url, filePath);
      const size = Fs.statSync(filePath).size;
      if (size < 10e6) throw new Error(`${assetName} is only ${size} bytes`);
      console.log('Uploading %s (%s MB)', assetName, Math.round(size / 1e6));
      await store.upload(version, os, filePath);
      Fs.unlinkSync(filePath);
    }
  }
}

main().catch(err => {
  console.log('Exception occurred', err);
  process.exit(1);
});
