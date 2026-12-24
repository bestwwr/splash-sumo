import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["test/room.test.ts", "test/jwt.test.ts", "test/supabaseAdmin.test.ts", "test/stats.test.ts", "test/analytics.test.ts", "test/account.test.ts", "test/apple.test.ts", "test/origins.test.ts", "test/requestLimits.test.ts"], environment: "node" } });
