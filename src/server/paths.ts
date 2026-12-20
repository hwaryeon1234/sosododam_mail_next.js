import path from "node:path";
import fs from "node:fs";

export function dataDir(): string {
  const dir = path.resolve(/*turbopackIgnore: true*/ process.env.MAIL_DATA_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), "data"));
  if (!fs.existsSync(/*turbopackIgnore: true*/ dir)) fs.mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true, mode: 0o700 });
  return dir;
}
