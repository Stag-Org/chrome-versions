import { httpGetText } from './http';

/**
 * Chrome builds stored as OCI artifacts in a container registry (by default the private
 * ghcr.io/stag-org/chrome-builds in Stag-Org's GitHub Packages). Each build is one tag,
 * `<fullVersion>-<os>`, whose single layer is the same chrome_<fullVersion>_<os>.tar.gz that
 * GitHub releases held. Nothing here needs Docker: it is the registry's HTTP API.
 */
export const defaultRegistryImage = 'ghcr.io/stag-org/chrome-builds';

export const chromeLayerMediaType = 'application/vnd.stag-org.chrome.tar+gzip';

export function getRegistryImage(): string {
  return process.env.CHROME_BUILDS_IMAGE || defaultRegistryImage;
}

export function getRegistryTag(fullVersion: string, osPlatformName: string): string {
  return `${fullVersion}-${osPlatformName}`;
}

/**
 * "ghcr.io/stag-org/chrome-builds" (https), or with an explicit scheme such as
 * "http://localhost:5000/chrome-builds" for a local test registry.
 */
export function parseImage(image: string): { origin: string; name: string } {
  let rest = image.trim().replace(/\/+$/, '');
  let scheme = 'https://';
  const schemeMatch = rest.match(/^(https?:\/\/)(.*)$/);
  if (schemeMatch) {
    scheme = schemeMatch[1];
    rest = schemeMatch[2];
  }
  const slash = rest.indexOf('/');
  if (slash < 1 || slash === rest.length - 1) {
    throw new Error(`Invalid registry image "${image}": expected <host>/<repository>`);
  }
  return { origin: `${scheme}${rest.slice(0, slash)}`, name: rest.slice(slash + 1).toLowerCase() };
}

export class RegistryNotFoundError extends Error {}

export interface IRegistryBlob {
  url: string;
  headers: Record<string, string>;
  digest: string;
  size?: number;
}

const manifestAccept = [
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

/**
 * Finds the layer holding `filename` in `image:tag` and returns how to download it. A registry that
 * wants a token answers 401 with a Bearer challenge; the token is then requested from its realm with
 * `githubToken` (any classic token with read:packages, for ghcr.io) as the password.
 */
export async function getRegistryBlob(
  image: string,
  tag: string,
  filename: string,
  githubToken?: string,
): Promise<IRegistryBlob> {
  const { origin, name } = parseImage(image);
  const manifestUrl = `${origin}/v2/${name}/manifests/${encodeURIComponent(tag)}`;

  let auth: Record<string, string> = {};
  let response = await httpGetText(manifestUrl, { Accept: manifestAccept });
  if (response.statusCode === 401) {
    const bearer = await getBearerToken(response.headers['www-authenticate'], name, githubToken);
    auth = { Authorization: `Bearer ${bearer}` };
    response = await httpGetText(manifestUrl, { Accept: manifestAccept, ...auth });
  }
  if (response.statusCode === 404) {
    throw new RegistryNotFoundError(`${image}:${tag} not found`);
  }
  if (response.statusCode !== 200) {
    throw new Error(
      `${image}:${tag}: the registry returned ${response.statusCode}. ${response.body.slice(
        0,
        300,
      )}`,
    );
  }

  const manifest = JSON.parse(response.body);
  const layers: { digest: string; size?: number; mediaType?: string; annotations?: any }[] =
    manifest.layers ?? [];
  const layer =
    layers.find(x => x.annotations?.['org.opencontainers.image.title'] === filename) ??
    (layers.length === 1 ? layers[0] : undefined);
  if (!layer?.digest) throw new Error(`${image}:${tag} has no layer ${filename}`);

  return {
    url: `${origin}/v2/${name}/blobs/${layer.digest}`,
    headers: auth,
    digest: layer.digest,
    size: layer.size,
  };
}

async function getBearerToken(
  challenge: string | undefined,
  name: string,
  githubToken?: string,
): Promise<string> {
  const params = parseChallenge(challenge);
  if (!params.realm) {
    throw new Error(`The registry asked for authentication without a token realm (${challenge})`);
  }
  const url = new URL(params.realm);
  if (params.service) url.searchParams.set('service', params.service);
  url.searchParams.set('scope', params.scope || `repository:${name}:pull`);

  const headers: Record<string, string> = {};
  if (githubToken) {
    headers.Authorization = `Basic ${Buffer.from(`token:${githubToken}`).toString('base64')}`;
  }
  const response = await httpGetText(url.href, headers);
  if (response.statusCode !== 200) {
    throw new Error(
      `The registry refused a token (${response.statusCode}). ` +
        (githubToken
          ? 'Check that the token is a classic token with read:packages that can read the package.'
          : 'Set CHROME_VERSIONS_TOKEN (or GITHUB_PACKAGES_TOKEN) to a token that can read it.'),
    );
  }
  const body = JSON.parse(response.body);
  const token = body.token ?? body.access_token;
  if (!token) throw new Error('The registry returned no token');
  return token;
}

function parseChallenge(challenge: string | undefined): Record<string, string> {
  const values: Record<string, string> = {};
  if (!challenge || !/^Bearer\s/i.test(challenge)) return values;
  const pattern = /(\w+)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(challenge.slice(7)))) {
    values[match[1].toLowerCase()] = match[2];
  }
  return values;
}
