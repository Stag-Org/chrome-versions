import * as http from 'http';
import * as https from 'https';
import { getRequestOptionsWithProxy } from './proxy';

export function httpGet(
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
      // Redirects from the GitHub API and from container registries go to signed storage urls that
      // reject an Authorization header, so only keep headers when staying on the same host.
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

export interface IHttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/** A GET whose response body is read as text, whatever the status code. */
export function httpGetText(url: string, headers?: Record<string, string>): Promise<IHttpResponse> {
  return new Promise((resolve, reject) => {
    const request = httpGet(
      url,
      response => {
        const chunks: Buffer[] = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () =>
          resolve({
            statusCode: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
      headers,
    );
    request.once('error', reject);
  });
}
