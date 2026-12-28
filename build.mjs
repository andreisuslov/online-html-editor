import * as esbuild from 'esbuild';
import { copyFileSync, writeFileSync } from 'node:fs';

copyFileSync('src/index.html', 'docs/index.html');
copyFileSync('src/icon.svg', 'docs/icon.svg');
writeFileSync('docs/.nojekyll', '');

const options = {
  entryPoints: { app: 'src/main.js' },
  bundle: true, minify: true, format: 'esm', target: 'es2022',
  outdir: 'docs', loader: { '.woff2': 'file' }, assetNames: 'fonts/[name]', logLevel: 'info',
};
if (process.argv.includes('--serve')) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: 'docs', port: 4173 });
  console.log(`http://localhost:${port}`);
} else await esbuild.build(options);
