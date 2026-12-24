// Standard TanStack Start + Vite + React + Tailwind + Nitro config.
// Nitro picks its deploy preset from the environment: on Vercel it builds the
// Vercel Build Output API (.vercel/output); locally it builds a Node server (.output).
import { defineConfig, loadEnv } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";
import { nitro } from "nitro/vite";

export default defineConfig(({ command, mode }) => {
  const isDevBuild = command === "build" && mode === "development";

  // Inline every VITE_* variable (from .env files and the process env) for client and SSR code.
  const envDefine: Record<string, string> = {};
  for (const [key, value] of Object.entries(loadEnv(mode, process.cwd(), "VITE_"))) {
    envDefine[`import.meta.env.${key}`] = JSON.stringify(value);
  }

  return {
    define: envDefine,
    environments: {
      client: {
        ...(isDevBuild ? { define: { "process.env.NODE_ENV": JSON.stringify("development") } } : {}),
        build: {
          rollupOptions: {
            output: {
              // Rolldown ignores `manualChunks` when `codeSplitting` is set, so the groups live here.
              // tslib helpers are shared by Supabase and by UI libraries (for example the Sheet
              // dialog). Keep them in their own chunk, and do not pull shared dependencies into the
              // supabase chunk, so storefront chunks that only need the helpers never download Supabase JS.
              codeSplitting: {
                includeDependenciesRecursively: false,
                groups: [
                  { name: "tslib", test: /node_modules[\\/]tslib[\\/]/ },
                  {
                    name: "supabase",
                    test: /node_modules[\\/]@supabase[\\/]|src[\\/]integrations[\\/]supabase[\\/]client\.ts/,
                  },
                ],
              },
            },
          },
        },
      },
    },
    ...(isDevBuild ? { esbuild: { keepNames: true } } : {}),
    css: { transformer: "lightningcss" },
    resolve: {
      alias: { "@": `${process.cwd()}/src` },
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
    optimizeDeps: {
      include: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime"],
    },
    server: { host: "::", port: 8080 },
    plugins: [
      tailwindcss(),
      tsConfigPaths({ projects: ["./tsconfig.json"] }),
      tanstackStart({
        importProtection: {
          behavior: "error",
          client: { files: ["**/server/**"], specifiers: ["server-only"] },
        },
        // Use src/server.ts (our SSR error wrapper) as the server entry.
        server: { entry: "server" },
      }),
      ...(command === "build" ? [nitro()] : []),
      viteReact(),
    ],
  };
});
