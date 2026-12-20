import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./paths";

/**
 * 계정 비밀번호 암호화 (AES-256-GCM).
 * 키: MAIL_SECRET_KEY(hex 64자) 또는 data/.secret.key (최초 실행 시 자동 생성, 0600 권한).
 */
let cachedKey: Buffer | null = null;

function getKey(): Buffer {
  if (cachedKey) return cachedKey;
  const envKey = process.env.MAIL_SECRET_KEY;
  if (envKey) {
    const buf = Buffer.from(envKey, "hex");
    if (buf.length !== 32) throw new Error("MAIL_SECRET_KEY는 32바이트 hex(64자)여야 합니다.");
    cachedKey = buf;
    return buf;
  }
  const keyPath = path.join(dataDir(), ".secret.key");
  if (fs.existsSync(keyPath)) {
    cachedKey = Buffer.from(fs.readFileSync(keyPath, "utf8").trim(), "hex");
  } else {
    cachedKey = crypto.randomBytes(32);
    fs.writeFileSync(keyPath, cachedKey.toString("hex"), { mode: 0o600 });
  }
  return cachedKey;
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64"), tag.toString("base64"), enc.toString("base64")].join(":");
}

export function decryptSecret(payload: string): string {
  const [v, ivB64, tagB64, dataB64] = payload.split(":");
  if (v !== "v1") throw new Error("알 수 없는 암호화 형식");
  const decipher = crypto.createDecipheriv("aes-256-gcm", getKey(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}
