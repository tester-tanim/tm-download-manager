/**
 * Short-lived map of recent requests and the headers the browser sent
 * (`webRequest.onSendHeaders` with `extraHeaders` in Chromium so Cookie and
 * Referer are visible). The downloads API exposes no request headers, so
 * capture and media sniffing look requests up here.
 */
import { IS_FIREFOX, api } from '../shared/api';

export interface RequestInfo {
  requestId: string;
  url: string;
  /** First URL of a redirect chain. */
  originalUrl?: string;
  method: string;
  tabId: number;
  frameId: number;
  type: string;
  referer?: string;
  origin?: string;
  cookie?: string;
  /** A page form's URL-encoded body, so the app can send the same request. */
  postData?: string;
  /** Reached through a redirect from a POST: `url` alone is what to fetch. */
  afterPost?: boolean;
  ts: number;
}

const TTL_MS = 60_000;
const MAX_BY_URL = 400;

/** Larger forms stay in the browser. */
const MAX_POST_BYTES = 64 * 1024;
const bodies = new Map<string, string>();

/** The parsed form fields as the body a URL-encoded form sends, or nothing if too large. */
export function formBody(formData: Record<string, unknown[]> | undefined): string | undefined {
  if (!formData) return undefined;
  const params = new URLSearchParams();
  for (const [name, values] of Object.entries(formData)) {
    for (const v of values) {
      if (typeof v !== 'string') return undefined;
      params.append(name, v);
    }
  }
  const body = params.toString();
  return body.length <= MAX_POST_BYTES ? body : undefined;
}

const byId = new Map<string, RequestInfo>();
const byUrl = new Map<string, RequestInfo>();

export const TRACKED_TYPES = ['main_frame', 'sub_frame', 'media', 'xmlhttprequest', 'other', 'object'] as chrome.webRequest.ResourceType[];

function remember(info: RequestInfo): void {
  byUrl.delete(info.url);
  byUrl.set(info.url, info);
  if (byUrl.size > MAX_BY_URL) {
    const cutoff = Date.now() - TTL_MS;
    for (const [k, v] of byUrl) {
      if (byUrl.size <= MAX_BY_URL * 0.75 && v.ts >= cutoff) break;
      byUrl.delete(k);
    }
  }
}

function header(headers: chrome.webRequest.HttpHeader[] | undefined, name: string): string | undefined {
  const h = headers?.find((x) => x.name.toLowerCase() === name);
  return h?.value;
}

export function initRequestTracking(): void {
  const filter: chrome.webRequest.RequestFilter = { urls: ['<all_urls>'], types: TRACKED_TYPES };
  const spec: string[] = ['requestHeaders'];
  const extra = (api.webRequest as unknown as { OnSendHeadersOptions?: { EXTRA_HEADERS?: string } }).OnSendHeadersOptions?.EXTRA_HEADERS;
  if (!IS_FIREFOX && extra) spec.push(extra);

  // Page navigations only: a form's download, not what a page's scripts post.
  api.webRequest.onBeforeRequest.addListener(
    (d) => {
      const body = d.method === 'POST' ? formBody(d.requestBody?.formData as Record<string, unknown[]> | undefined) : undefined;
      if (body === undefined) bodies.delete(d.requestId);
      else bodies.set(d.requestId, body);
      return undefined;
    },
    { urls: ['<all_urls>'], types: ['main_frame', 'sub_frame'] as chrome.webRequest.ResourceType[] },
    ['requestBody'],
  );

  api.webRequest.onSendHeaders.addListener(
    (d) => {
      const prev = byId.get(d.requestId);
      // A multipart form (file upload) can't be rebuilt from the parsed fields.
      const urlEncoded = header(d.requestHeaders, 'content-type')?.toLowerCase().startsWith('application/x-www-form-urlencoded');
      const postData = d.method === 'POST' && urlEncoded ? bodies.get(d.requestId) : undefined;
      const info: RequestInfo = {
        requestId: d.requestId,
        url: d.url,
        method: d.method,
        tabId: d.tabId,
        frameId: d.frameId,
        type: d.type,
        referer: header(d.requestHeaders, 'referer'),
        origin: header(d.requestHeaders, 'origin'),
        cookie: header(d.requestHeaders, 'cookie'),
        ts: Date.now(),
        ...(postData !== undefined ? { postData } : {}),
        ...(d.method === 'GET' && (prev?.method === 'POST' || prev?.afterPost) ? { afterPost: true } : {}),
        ...(prev ? { originalUrl: prev.originalUrl ?? prev.url } : {}),
      };
      byId.set(d.requestId, info);
      remember(info);
    },
    filter,
    spec as chrome.webRequest.OnSendHeadersOptions[],
  );

  const done = (d: { requestId: string }) => {
    bodies.delete(d.requestId);
    // Keep it briefly: onDeterminingFilename can fire after onCompleted for tiny files.
    setTimeout(() => byId.delete(d.requestId), 5000);
  };
  api.webRequest.onCompleted.addListener(done, filter);
  api.webRequest.onErrorOccurred.addListener(done, filter);
}

export function requestById(id: string): RequestInfo | undefined {
  return byId.get(id);
}

/** Most recent request for `url` within the TTL. */
export function requestByUrl(url: string | undefined): RequestInfo | undefined {
  if (!url) return undefined;
  const r = byUrl.get(url);
  return r && Date.now() - r.ts <= TTL_MS ? r : undefined;
}
