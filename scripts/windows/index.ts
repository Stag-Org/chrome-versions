import { IBuildStore } from '../BuildStore';
import extractWindowsExe from '../windows/extractWindowsExe';
import { getAssetPath } from '../dirUtils';
import { downloadInstaller } from '../downloadInstaller';
import Versions from '../Versions';

export async function process(os: string, version: string, store: IBuildStore) {
  const assetPath = getAssetPath(os, version);
  const url = Versions.get(version)[os];

  const downloaded = await downloadInstaller(url, os, version);
  await extractWindowsExe(downloaded, assetPath, version);
  await store.upload(version, os, assetPath);
}
