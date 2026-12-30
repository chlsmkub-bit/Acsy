import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadUmd(relPath) {
  const fullPath = path.join(root, relPath);
  const code = fs.readFileSync(fullPath, 'utf8');
  const mod = { exports: {} };
  const ctx = { module: mod, exports: mod.exports, Buffer, TextEncoder, Uint8Array, Uint32Array, DataView, console };
  vm.runInNewContext(code, ctx, { filename: fullPath });
  return mod.exports;
}
