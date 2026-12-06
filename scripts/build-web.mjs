import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const output = join(root, 'dist');

async function files(directory) {
  return (await readdir(directory, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile()).map(entry => relative(directory, join(entry.parentPath, entry.name)));
}

const boardIcons = [
  'arrow-left', 'arrow-right', 'book-open-text', 'chevron-left', 'chevron-right', 'copy',
  'download', 'folder-open', 'folder-plus', 'grip-vertical', 'layout-grid',
  'log-out', 'maximize-2', 'minimize-2', 'minus', 'panel-right-close',
  'panel-right-open', 'plus', 'presentation', 'save', 'sparkles', 'square',
  'trash-2', 'undo-2', 'x',
];

async function buildBoardAssets() {
  const originalStyles = await readFile(join(root, 'web/board-base.css'), 'utf8');
  const icons = join(output, 'icons');
  const lucide = join(root, 'node_modules/lucide-static');
  await mkdir(icons, { recursive: true });
  await cp(join(lucide, 'LICENSE'), join(icons, 'LICENSE.txt'));
  await Promise.all(boardIcons.map(name => cp(join(lucide, 'icons', name + '.svg'), join(icons, name + '.svg'))));
  const iconStyles = boardIcons.map(name => '.icon-' + name + "{--icon:url('/icons/" + name + ".svg')}").join('\n');
  await writeFile(join(output, 'board.css'), '@scope (.storyboard) {\n' + originalStyles + '}\n' + iconStyles);
}

export async function build() {
  await rm(output, { recursive: true, force: true });
  await cp(join(root, 'web/public'), output, { recursive: true });
  await buildBoardAssets();
  const templates = [];
  const library = join(root, 'slide-kit');
  const entries = await readdir(library, { withFileTypes: true });
  for (const { name: id } of entries.filter(entry => entry.isDirectory())) {
    const source = join(library, id);
    const config = JSON.parse(await readFile(join(source, 'template.json'), 'utf8'));
    const destination = join(output, 'slide-kit', id);
    const theme = join(destination, 'theme');
    const prefix = '/slide-kit/' + id;
    await mkdir(theme, { recursive: true });
    await cp(join(source, config.starter), join(destination, 'starter.html'));
    await cp(join(source, 'theme'), theme, { recursive: true });
    if (config.example) await cp(join(root, config.example), join(destination, 'example.html'));
    templates.push({
      id, name: config.name, description: config.description,
      starter: prefix + '/starter.html', example: config.example ? prefix + '/example.html' : null,
      theme: prefix + '/theme/', stylesheets: config.stylesheets, assets: await files(theme),
    });
  }

  await writeFile(join(output, 'slide-kit', 'templates.json'), JSON.stringify(templates, null, 2));
  console.log(`Built ${templates.length} template(s) in dist/`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await build();
