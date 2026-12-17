import { getRegistryImage, parseImage } from '../packages/chrome-app/lib/registry';

/**
 * Stops a workflow before any Chrome build is uploaded unless the registry package holding the
 * builds exists and is not public. Builds are modified Google Chrome, which must not be published.
 * The package has to be created (private or internal) before the first upload: a package created
 * by a first push can get a visibility we did not choose. GitHub Packages on ghcr.io only.
 *
 * Needs CHROME_BUILDS_TOKEN (read:packages) and the package's owner, the organization.
 */
const allowedVisibilities = ['private', 'internal'];

async function main(): Promise<void> {
  const image = getRegistryImage();
  const { origin, name } = parseImage(image);
  if (new URL(origin).host !== 'ghcr.io') {
    console.log('%s is not on ghcr.io; skipping the visibility check', image);
    return;
  }
  const [org, ...rest] = name.split('/');
  const packageName = encodeURIComponent(rest.join('/'));
  const token = process.env.CHROME_BUILDS_TOKEN;
  if (!token) throw new Error('CHROME_BUILDS_TOKEN is not set');

  const response = await fetch(
    `https://api.github.com/orgs/${org}/packages/container/${packageName}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    },
  );
  if (response.status === 404) {
    throw new Error(
      `${image} does not exist (or the token can't see it). Create it as private before the first upload.`,
    );
  }
  if (!response.ok) {
    throw new Error(
      `GitHub API returned ${response.status} for ${image}: ${await response.text()}`,
    );
  }
  const { visibility } = await response.json();
  if (!allowedVisibilities.includes(visibility)) {
    throw new Error(`${image} is ${visibility}; refusing to upload Chrome builds to it`);
  }
  console.log('%s is %s', image, visibility);
}

main().catch(error => {
  console.error(error.message ?? error);
  process.exit(1);
});
