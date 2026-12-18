/**
 * Sets the admin password WITHOUT storing it in code.
 *
 *   ADMIN_PASSWORD='your-password' npm run admin:set-password
 *
 * Writes a git-ignored .admin-auth.json (scrypt salt+hash + random session
 * secret) used by the local server (serve.js).
 *
 * For Vercel, instead set environment variables (values are printed below):
 *   ADMIN_PASSWORD_HASH   scrypt$<saltB64>$<hashB64>
 *   ADMIN_SESSION_SECRET  random long string
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const password = process.env.ADMIN_PASSWORD;
if (!password) {
  console.error("Usage: ADMIN_PASSWORD='…' npm run admin:set-password");
  process.exit(1);
}

const salt = crypto.randomBytes(16);
const N = 32768, r = 8, p = 1;
/* Passwords are case-insensitive (see verifyPassword in server/admin-core.cjs) */
const normalized = password.normalize('NFKC').trim().toLowerCase();
const hash = crypto.scryptSync(normalized, salt, 64, { N, r, p, maxmem: 256 * 1024 * 1024 });
const sessionSecret = crypto.randomBytes(32).toString('base64');

const record = {
  salt: salt.toString('base64'),
  hash: hash.toString('base64'),
  sessionSecret,
  N, r, p,
};
fs.writeFileSync(path.join(ROOT, '.admin-auth.json'), JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });

console.log('Local admin password hash written to .admin-auth.json (git-ignored).');
console.log('For Vercel, set these environment variables:');
console.log(`  ADMIN_PASSWORD_HASH=scrypt$${record.salt}$${record.hash}`);
console.log(`  ADMIN_SESSION_SECRET=${sessionSecret}`);
