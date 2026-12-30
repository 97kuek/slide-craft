import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';

export async function buildPowerPoint(root, output) {
  await build({
    entryPoints: [join(root, 'app/web/public/pptx-import.js')],
    outfile: join(output, 'pptx-import.js'),
    platform: 'browser',
    format: 'esm',
    bundle: true,
    minify: true,
  });
  const packages = ['@meshesha/pptxjs', 'fflate'];
  const licenses = await Promise.all(packages.map(async name => {
    const license = await readFile(join(root, 'node_modules', name, 'LICENSE'), 'utf8');
    return name + '\n' + license;
  }));
  await writeFile(join(output, 'pptx-licenses.txt'), licenses.join('\n\n'));
}
