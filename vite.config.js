function gameLoadingManifest() {
  return {
    name: "stairway-game-loading-manifest",
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((item) => item.type === "chunk");
      const gameEntry = chunks.find((chunk) =>
        String(chunk.facadeModuleId || "").replace(/\\\\/g, "/").endsWith("/game/Game.js")
      );
      if (!gameEntry) return;

      const included = new Set();
      const includeChunk = (chunk) => {
        if (!chunk || included.has(chunk.fileName)) return;
        included.add(chunk.fileName);
        for (const dependencyName of chunk.imports || []) {
          const dependency = bundle[dependencyName];
          if (dependency?.type === "chunk") includeChunk(dependency);
        }
      };
      includeChunk(gameEntry);

      // Vite emits module workers as standalone JS assets. Preload the city worker
      // with the rest of the game so its code is ready when the map generation starts.
      const workerAssets = Object.values(bundle).filter((item) =>
        item.type === "asset" &&
        /world-generation\\.worker/i.test(`${item.name || ""} ${item.fileName}`)
      );
      const files = [
        ...[...included].map((fileName) => ({
          file: fileName,
          size: new TextEncoder().encode(bundle[fileName].code).length
        })),
        ...workerAssets.map((item) => ({
          file: item.fileName,
          size: new TextEncoder().encode(
            typeof item.source === "string" ? item.source : new TextDecoder().decode(item.source)
          ).length
        }))
      ].sort((a, b) => a.file.localeCompare(b.file));
      const totalBytes = files.reduce((sum, file) => sum + file.size, 0);

      this.emitFile({
        type: "asset",
        fileName: "game-load-manifest.json",
        source: JSON.stringify({ version: 1, files, totalBytes })
      });
    }
  };
}

import { defineConfig } from "vite";

export default defineConfig({
  plugins: [gameLoadingManifest()],
  base: "./",
  publicDir: "public",
  build: {
    outDir: "www",
    emptyOutDir: true,
    sourcemap: false,
    target: "es2022",
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      output: {
        codeSplitting: {
          minSize: 20000,
          groups: [
            { name: "react-vendor", test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/, priority: 30 },
            { name: "three-vendor", test: /node_modules[\\/]three[\\/]/, priority: 25 },
            { name: "r3f-vendor", test: /node_modules[\\/](?:@react-three|react-reconciler|@react-spring|camera-controls|suspend-react|@use-gesture|@pmndrs|zustand|maath)[\\/]/, priority: 20 },
            { name: "supabase-vendor", test: /node_modules[\\/]@supabase[\\/]/, priority: 15 },
            { name: "vendor", test: /node_modules[\\/]/, minSize: 100000, priority: 1 }
          ]
        }
      }
    }
  }
});
