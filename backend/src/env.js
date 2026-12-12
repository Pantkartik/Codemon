import path from "node:path";
import { fileURLToPath } from "node:url";

// Loads backend/.env into process.env. Import this file first in every entry
// point (server.js, migrate.js): other modules read configuration at import time.
//
// - The path is anchored to this file, so it works from any working directory.
// - Variables already set in the real environment win over the file, which is
//   what hosting platforms (Render, Vercel) rely on.
// - A missing file is fine in production, where there is no .env.
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "../.env");
try {
    process.loadEnvFile(file); // Node 20.12+ / 21.7+ / 22+
} catch (error) {
    if (error.code !== "ENOENT") throw error;
}
