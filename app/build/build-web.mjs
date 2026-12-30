import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPowerPoint } from './build-pptx.mjs';
import { buildSlideFormats } from './build-slide-formats.mjs';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const output = join(root, 'dist');

async function files(directory) {
  return (await readdir(directory, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile()).map(entry => relative(directory, join(entry.parentPath, entry.name)));
}

const boardIcons = [
  'arrow-left', 'arrow-right', 'check', 'chevron-down', 'chevron-left', 'chevron-right', 'chevron-up', 'circle-check', 'clock', 'copy',
  'download', 'file-pen-line', 'folder-open', 'folder-plus', 'grip-vertical', 'info', 'layout-grid', 'lightbulb',
  'maximize-2', 'minimize-2', 'mouse-pointer-2', 'minus', 'panel-right-close',
  'panel-right-open', 'pencil', 'plus', 'presentation', 'redo-2', 'refresh-cw', 'save', 'send', 'settings', 'square', 'terminal',
  'target', 'trash-2', 'triangle-alert', 'undo-2', 'users', 'x',
];

async function buildBoardAssets() {
  const originalStyles = await readFile(join(root, 'app/web/board-base.css'), 'utf8');
  const icons = join(output, 'icons');
  const lucide = join(root, 'node_modules/lucide-static');
  await mkdir(icons, { recursive: true });
  await cp(join(lucide, 'LICENSE'), join(icons, 'LICENSE.txt'));
  await Promise.all(boardIcons.map(name => cp(join(lucide, 'icons', name + '.svg'), join(icons, name + '.svg'))));
  const iconStyles = boardIcons.map(name => '.icon-' + name + "{--icon:url('/icons/" + name + ".svg')}").join('\n');
  await writeFile(join(output, 'board.css'), '@scope (.storyboard) {\n' + originalStyles + '}\n' + iconStyles);
}

async function buildSlideFonts() {
  const font = join(root, 'node_modules', '@fontsource-variable', 'noto-sans-jp');
  const destination = join(output, 'fonts', 'noto-sans-jp');
  await mkdir(destination, { recursive: true });
  const css = await readFile(join(font, 'index.css'), 'utf8');
  const license = await readFile(join(font, 'LICENSE'), 'utf8');
  await Promise.all([
    cp(join(font, 'files'), join(destination, 'files'), { recursive: true }),
    cp(join(font, 'LICENSE'), join(destination, 'LICENSE')),
    writeFile(join(destination, 'index.css'), '/*\n' + license + '\n*/\n' + css.replaceAll("'Noto Sans JP Variable'", "'Noto Sans JP'")),
  ]);
}

export async function build() {
  await rm(output, { recursive: true, force: true });
  await cp(join(root, 'app/web/public'), output, { recursive: true });
  await buildBoardAssets();
  await Promise.all([buildPowerPoint(root, output), buildSlideFormats(root, output), buildSlideFonts()]);
  const templates = [];
  const library = join(root, 'templates');
  const entries = await readdir(library, { withFileTypes: true });
  for (const { name: id } of entries.filter(entry => entry.isDirectory())) {
    const source = join(library, id);
    const config = JSON.parse(await readFile(join(source, 'template.json'), 'utf8'));
    // 保存済みの資料が /slide-kit/<id>/ を参照しているため、配信するときの名前は変えない。
    const destination = join(output, 'slide-kit', id);
    const theme = join(destination, 'theme');
    const prefix = '/slide-kit/' + id;
    await mkdir(theme, { recursive: true });
    await cp(join(source, config.starter), join(destination, 'starter.html'));
    await cp(join(source, 'theme'), theme, { recursive: true });
    if (config.example) await cp(join(source, config.example), join(destination, 'example.html'));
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
