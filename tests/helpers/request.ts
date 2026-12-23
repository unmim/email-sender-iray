interface MockRequestOptions {
  cookies?: string[];
  method?: string;
}

interface MockRequest {
  nextUrl: URL;
  url: string;
  method: string;
  headers: {
    get: (name: string) => string | null;
  };
}

export function createMockRequest(path: string, options: MockRequestOptions = {}): MockRequest {
  const { cookies = [], method = "GET" } = options;
  const url = `http://localhost:3000${path}`;
  const cookieHeader = cookies.length > 0 ? cookies.join("; ") : null;

  return {
    nextUrl: new URL(url),
    url,
    method,
    headers: {
      get: (name: string) => {
        if (name === "cookie") return cookieHeader;
        return null;
      },
    },
  };
}

export function createMockResponse(response: {
  status: number;
  headers?: { entries?: () => IterableIterator<[string, string]> };
  url: string;
  body?: unknown;
}) {
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers?.entries?.() || []),
    url: response.url,
    body: response.body,
  };
}
