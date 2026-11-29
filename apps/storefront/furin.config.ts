import { vercel } from "@teyik0/furin/adapters/vercel";
import { defineConfig } from "@teyik0/furin/config";

export default defineConfig({
  serverEntry: "src/server.ts",
  targets: ["bun", vercel({ regions: ["fra1"] })],
});
