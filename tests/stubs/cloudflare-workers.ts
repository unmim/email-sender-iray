const globalStore = globalThis as typeof globalThis & {
  __cloudflareWorkersTestEnv?: Record<string, string | undefined>;
};

if (!globalStore.__cloudflareWorkersTestEnv) {
  globalStore.__cloudflareWorkersTestEnv = {};
}

export const env: Record<string, string | undefined> = globalStore.__cloudflareWorkersTestEnv;
