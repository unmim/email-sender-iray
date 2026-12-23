// Client-side shim for cloudflare:workers.
// This module is only loaded in the client environment where the actual
// cloudflare:workers virtual module doesn't exist. Server environments
// use the real module provided by @cloudflare/vite-plugin.

export const env = new Proxy({} as Record<string, unknown>, {
  get(_target, prop) {
    throw new Error(
      `[cloudflare:workers] Attempted to access binding "${String(prop)}" on the client. ` +
        `This module should only be imported in server contexts (server actions, RSC, SSR).`,
    );
  },
});
