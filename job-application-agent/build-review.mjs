import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('./review-ui/', import.meta.url));
await mkdir(root + 'dist', { recursive: true });
await build({ entryPoints: [root + 'main.tsx'], bundle: true, outfile: root + 'dist/app.js', format: 'iife', target: 'es2022', jsx: 'automatic' });
await copyFile(root + 'index.html', root + 'dist/index.html');
await copyFile(root + 'style.css', root + 'dist/style.css');
