import { HTTPException } from 'hono/http-exception';

/** Client-visible error with a stable machine-readable `code`. */
export function apiError(status: 400 | 401 | 403 | 404 | 409 | 429 | 502, code: string, message: string) {
  return new HTTPException(status, {
    res: Response.json({ error: { code, message } }, { status }),
  });
}

export const badRequest = (message: string, code = 'bad_request') => apiError(400, code, message);
export const unauthorized = (message = 'Authentication required') =>
  apiError(401, 'unauthorized', message);
export const notFound = (message = 'Not found') => apiError(404, 'not_found', message);
export const conflict = (message: string, code = 'conflict') => apiError(409, code, message);
export const upstreamError = (message: string, code = 'upstream_error') =>
  apiError(502, code, message);
