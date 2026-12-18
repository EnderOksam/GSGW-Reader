import adapter from "@sveltejs/adapter-static";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

// SvelteKit reloads this config for the server and client build phases.
const buildVersion = process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA
  || (process.env.IREUM_BUILD_VERSION ??= Date.now().toString());

/** @type {import('@sveltejs/kit').Config} */
const config = {
  extensions: [".svelte"],
  preprocess: [
    vitePreprocess(),
  ],
  kit: {
    adapter: adapter({ strict: false, fallback: "404.html" }),
    version: {
      name: buildVersion,
    },

    prerender: {
      concurrency: 5,
      crawl: true,
      handleHttpError: ({ status, message }) => {
        if (status >= 500) throw new Error(message);
        console.warn(message);
      },
      handleUnseenRoutes: "warn",
    },

    alias: {
      $lib: "./src/lib",
    },
  },
};

export default config;
