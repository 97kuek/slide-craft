import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';

export async function buildSlideFormats(root, output) {
  await build({
    entryPoints: ['pdf-import.js', 'slide-export.js'].map(name => join(root, 'app/web/public', name)),
    outdir: output, platform: 'browser', format: 'esm', bundle: true, minify: true,
    external: ['./pptx-import.js'],
  });
  const pdfjs = join(root, 'node_modules', 'pdfjs-dist');
  const target = join(output, 'pdfjs');
  await mkdir(target, { recursive: true });
  await Promise.all([
    cp(join(pdfjs, 'build/pdf.worker.min.mjs'), join(target, 'pdf.worker.mjs')),
    cp(join(pdfjs, 'cmaps'), join(target, 'cmaps'), { recursive: true }),
    cp(join(pdfjs, 'standard_fonts'), join(target, 'standard_fonts'), { recursive: true }),
  ]);
  const packages = ['pdfjs-dist', 'pptxgenjs', 'html-to-image', 'pdf-lib', '@pdf-lib/standard-fonts', '@pdf-lib/upng', 'pako', 'jszip'];
  const notices = await Promise.all(packages.map(async name => {
    const folder = join(root, 'node_modules', name);
    for (const filename of ['LICENSE', 'LICENSE.txt', 'LICENSE.md', 'LICENSE.markdown']) {
      try { return name + '\n' + await readFile(join(folder, filename), 'utf8'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    throw new Error('License file missing for ' + name);
  }));
  await writeFile(join(output, 'slide-format-licenses.txt'), notices.join('\n\n'));
}
