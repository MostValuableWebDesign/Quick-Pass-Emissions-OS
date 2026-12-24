import { defineConfig } from "drizzle-kit";
import path from "path";

const url = new URL(process.env.SCAFFOLD_DATABASE_URL ?? "about:blank");
if (
  process.env.NODE_ENV === "production" ||
  process.env.REPLIT_DEPLOYMENT ||
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  url.hostname !== "127.0.0.1" ||
  url.search ||
  !/^\/scaffold_[a-z0-9_]+_test$/.test(url.pathname)
) {
  throw new Error("Drizzle requires a separate local scaffold test database.");
}

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  dialect: "postgresql",
  dbCredentials: {
    url: url.href,
  },
});
