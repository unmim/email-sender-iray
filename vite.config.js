import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";
import path from "path";

const root = process.cwd();
const cloudflareWorkersShim = path.resolve(root, "src/shims/cloudflare-workers.ts");

export default defineConfig({
  plugins: [
    vinext(),
    cloudflare({
      viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
    }),
    {
      name: "cloudflare-workers-client-shim",
      resolveId(id) {
        if (id === "cloudflare:workers") {
          return cloudflareWorkersShim;
        }
      },
    },
  ],
  optimizeDeps: {
    exclude: ["vinext"],
  },
  build: {
    rolldownOptions: {
      external: ["cloudflare:workers"],
    },
  },
});
