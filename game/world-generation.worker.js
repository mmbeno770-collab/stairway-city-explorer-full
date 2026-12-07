import { generateWorld } from "./world.js";

const WORLD_CACHE_DB = "stairway-city-world-cache";
const WORLD_CACHE_STORE = "generated-worlds";
const WORLD_CACHE_KEY = "mainland-seed-7-schema-3";

function openWorldDatabase() {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB is unavailable"));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(WORLD_CACHE_DB, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(WORLD_CACHE_STORE)) database.createObjectStore(WORLD_CACHE_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open world cache"));
    request.onblocked = () => reject(new Error("World cache upgrade was blocked"));
  });
}

async function readCachedWorld() {
  let database;
  try {
    database = await openWorldDatabase();
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(WORLD_CACHE_STORE, "readonly");
      const request = transaction.objectStore(WORLD_CACHE_STORE).get(WORLD_CACHE_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Could not read world cache"));
    });
  } catch {
    return null;
  } finally {
    database?.close();
  }
}

async function saveCachedWorld(world) {
  let database;
  try {
    database = await openWorldDatabase();
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(WORLD_CACHE_STORE, "readwrite");
      transaction.objectStore(WORLD_CACHE_STORE).put(world, WORLD_CACHE_KEY);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("Could not save world cache"));
      transaction.onabort = () => reject(transaction.error || new Error("World cache save was aborted"));
    });
  } finally {
    database?.close();
  }
}

self.addEventListener("message", async (event) => {
  const requestedSeed = Number(event.data?.seed);
  const seed = Number.isFinite(requestedSeed) ? requestedSeed : 7;
  const startedAt = performance.now();

  self.postMessage({ type: "progress", progress: 80, message: "בודקים אם מפת העיר כבר שמורה במכשיר..." });

  try {
    const cached = await readCachedWorld();
    if (cached && Array.isArray(cached.boxes) && Array.isArray(cached.buildings)) {
      // Reuse the already-built city, but move the player to the clear central plaza.
      cached.spawn = [0, .2, -5];
      self.postMessage({ type: "ready", world: cached, cached: true });
      saveCachedWorld(cached).catch((error) => {
        self.postMessage({ type: "cache-warning", message: error?.message || "שמירת נקודת ההתחלה נכשלה" });
      });
      return;
    }

    self.postMessage({ type: "progress", progress: 82, message: "בונים את הרחובות, הבניינים והפארקים..." });
    const world = generateWorld(seed);
    if (!world || !Array.isArray(world.boxes) || !Array.isArray(world.buildings)) {
      throw new Error("מפת העיר שנוצרה אינה תקינה");
    }

    self.postMessage({
      type: "ready",
      world,
      cached: false,
      durationMs: Math.round(performance.now() - startedAt)
    });

    saveCachedWorld(world).catch((error) => {
      self.postMessage({ type: "cache-warning", message: error?.message || "שמירת המפה נכשלה" });
    });
  } catch (error) {
    self.postMessage({ type: "error", message: String(error?.message || error || "שגיאה לא ידועה ביצירת העיר") });
  }
});
