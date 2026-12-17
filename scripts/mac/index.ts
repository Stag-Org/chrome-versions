import { IBuildStore } from '../BuildStore';
import { getAssetPath } from '../dirUtils';
import { downloadInstaller } from '../downloadInstaller';
import convertMacDmg from './convertMacDmg';
import Versions from '../Versions';

export async function process(os: string, version: string, store: IBuildStore) {
  const assetPath = getAssetPath(os, version);
  const downloadPage = Versions.get(version)[os];

  const downloadedPath = await downloadInstaller(downloadPage, os, version);
  await convertMacDmg(downloadedPath, assetPath, version, os === 'mac_arm64');

  await store.upload(version, os, assetPath);
}
