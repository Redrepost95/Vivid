import { cloudflare } from "@cloudflare/vite-plugin";
import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

const ONLINE_SERVER_URL = process.env.VIVID_API_ORIGIN || "https://vivid.redrepost84.workers.dev";
const BUILD_STAMP = new Date().toISOString().replace(/[:.]/g, "-");
const BUILT_AT = Date.now();

function versionManifestPlugin(buildId: string, builtAt: number): Plugin {
  return {
    name: "vivid-version-manifest",
    apply: "build",
    closeBundle() {
      const clientOut = path.resolve(process.cwd(), "dist/client");
      if (fs.existsSync(clientOut)) {
        fs.writeFileSync(
          path.join(clientOut, "version.json"),
          JSON.stringify({ buildId, builtAt }),
        );
      }
    },
  };
}

export default defineConfig(({ command, mode, isPreview }) => {
  const isLocalBuild = command === "build" || isPreview || mode === "local";
  const buildId = command === "build" ? BUILD_STAMP : "dev";

  if (isLocalBuild) {
    return {
      define: {
        __VIVID_BUILD_ID__: JSON.stringify(buildId),
        __VIVID_BUILT_AT__: JSON.stringify(BUILT_AT),
      },
      plugins: [cloudflare(), versionManifestPlugin(buildId, BUILT_AT)],
    };
  }

  return {
    define: {
      __VIVID_BUILD_ID__: JSON.stringify("dev"),
      __VIVID_BUILT_AT__: JSON.stringify(BUILT_AT),
    },
    server: {
      port: 5174,
      proxy: {
        "/api": {
          target: ONLINE_SERVER_URL,
          changeOrigin: true,
          secure: true,
          ws: true,
          configure: (proxy) => {
            proxy.on("proxyRes", (proxyRes) => {
              const rawCookies = proxyRes.headers["set-cookie"];
              if (Array.isArray(rawCookies)) {
                proxyRes.headers["set-cookie"] = rawCookies.map((c) =>
                  c.replace(/;\s*Secure\b/gi, ""),
                );
              }
            });
          },
        },
      },
    },
  };
});
