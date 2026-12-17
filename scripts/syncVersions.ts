import versions from '../versions.json';
import GithubReleases from './GithubReleases';
import { getAssetName } from './dirUtils';
import * as Mac from './mac';
import * as Windows from './windows';
import * as Debian from './debian';

const osesToSync = process.env.SYNC_OS_KEYS.split(',').map(x => x.trim());
// Only build releases from this Chrome major version up. versions.json keeps Ulixee's history
// back to Chrome 80, and Google no longer serves most of those installers.
export const MIN_MAJOR_VERSION_TO_SYNC = Number(process.env.MIN_MAJOR_VERSION ?? 159);

async function syncVersions() {
  const releases = new GithubReleases();
  const versionEntries = Object.entries(versions).filter(
    ([version]) => Number(version.split('.')[0]) >= MIN_MAJOR_VERSION_TO_SYNC,
  );
  // sort by version key descending
  versionEntries.sort((a, b) => {
    return a[0].localeCompare(b[0]);
  });
  for (const [version, urls] of versionEntries) {
    let release = await releases.get(version);
    if (!release) {
      console.log('Creating missing Chrome Release for %s', version);
      release = await releases.create(version);
    }

    for (const osToSync of osesToSync) {
      let assetName = getAssetName(osToSync, version);
      const existingAsset = release.assets.find(a => a.name === assetName);
      if (existingAsset) {
        continue;
      }
      const url = urls[osToSync];
      if (!url) {
        continue;
      }

      console.log(`Asset needed for Chrome %s on %s`, version, osToSync);

      if (osToSync === 'win32' || osToSync === 'win64') {
        await Windows.process(osToSync, version, releases);
      } else if (osToSync === 'mac' || osToSync === 'mac_arm64') {
        await Mac.process(osToSync, version, releases);
      } else if (osToSync === 'linux' || osToSync === 'linux_arm64') {
        await Debian.process(osToSync, version, releases);
      }
    }
  }

  process.exit();
}

syncVersions().catch(err => {
  console.log('Exception occurred', err);
  process.exit(1);
});
