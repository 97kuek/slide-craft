const virtualOrigin = 'https://local-file.invalid';
const activeAsset = /^(?:data:|#)/i;
const picture = /\.(?:png|jpe?g|gif|webp|svg|avif|ico|bmp|woff2?|ttf)$/i;
const styles = /\.css$/i;
const sourceAsset = /^\/api\/source-assets\/[0-9a-f]{16}\//;

function canReadSource(path) {
  return sourceAsset.test(path) && (picture.test(path) || styles.test(path) || /\.otf$/i.test(path));
}
const notoFont = /^\/fonts\/noto-sans-jp\/(?:index\.css|files\/noto-sans-jp-[a-z0-9-]+\.woff2)$/;
const oldNotoStylesheet = /^https:\/\/fonts\.googleapis\.com\/css2\?family=Noto\+Sans\+JP(?:[&:]|$)/i;
const cssMarkup = text => text.replace(/<\/style/gi, '\\3c /style');

function pathFor(ref, base) {
  if (!ref || activeAsset.test(ref)) return null;
  try {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(ref)) {
      const target = new URL(ref, location.origin);
      return target.origin === location.origin ? decodeURIComponent(target.pathname) : null;
    }
    return decodeURIComponent(new URL(ref, virtualOrigin + base).pathname);
  } catch {
    return null;
  }
}

async function replaceAsync(text, pattern, replace) {
  const matches = [...text.matchAll(pattern)];
  const replacements = await Promise.all(matches.map(replace));
  let tail = 0;
  const chunks = [];
  for (const [index, match] of matches.entries()) {
    chunks.push(text.slice(tail, match.index), replacements[index]);
    tail = match.index + match[0].length;
  }
  return chunks.join('') + text.slice(tail);
}

function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function createResources(templates) {
  const packaged = new Set(templates.flatMap(template => template.assets.map(path => template.theme + path)));
  const packageCache = new Map();
  const local = new Map();
  const isPackaged = path => packaged.has(path) || notoFont.test(path ?? '');

  function addFiles(files) {
    for (const file of files) {
      if (file.size > 8 * 1024 * 1024 || !(picture.test(file.name) || styles.test(file.name))) continue;
      local.set('/' + (file.webkitRelativePath || file.name), file);
    }
  }

  function resolve(ref, base, template) {
    const path = pathFor(ref, base);
    if (!path) return null;
    if (local.has(path)) return path;
    if (isPackaged(path) || canReadSource(path)) return path;
    const name = path.split('/').at(-1);
    if (template?.stylesheets.includes(name)) return template.theme + name;
    const asset = path.match(/\/assets\/(.+)$/)?.[1];
    if (asset && template) {
      const themePath = template.theme + 'assets/' + asset;
      if (packaged.has(themePath)) return themePath;
    }
    return null;
  }

  async function get(path) {
    if (local.has(path)) return local.get(path);
    if (!packageCache.has(path)) {
      packageCache.set(path, fetch(path.split('/').map(encodeURIComponent).join('/')).then(response => {
        if (!response.ok) throw new Error('素材を読み込めませんでした。');
        return response.blob();
      }).catch(error => {
        packageCache.delete(path);
        throw error;
      }));
    }
    return packageCache.get(path);
  }

  async function readAsset(path, temporary) {
    try { return await get(path); }
    catch (error) {
      if (!temporary || !canReadSource(path)) throw error;
      return null;
    }
  }

  async function css(text, base, template, { temporary, keepTheme, preview } = {}, trail = new Set()) {
    const urls = await replaceAsync(text, /(@import\s+(?:url\(\s*)?)(?:"([^"]+)"|'([^']+)'|([^\s;)]+))\s*\)?([^;]*);|url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, async match => {
      const imported = !!match[1];
      const ref = (match[2] ?? match[3] ?? match[4] ?? match[6] ?? match[7] ?? match[8] ?? '').trim();
      if (!imported && activeAsset.test(ref)) return match[0];
      const path = imported && oldNotoStylesheet.test(ref) ? '/fonts/noto-sans-jp/index.css' : resolve(ref, base, template);
      if (!path || (keepTheme && isPackaged(path))) return temporary ? (imported ? '' : 'url("")') : match[0];
      if (imported) {
        if (trail.has(path) || trail.size > 12 || !styles.test(path)) return '';
        const file = await readAsset(path, temporary);
        if (!file) return '';
        const content = await css(await file.text(), path, template, { temporary, keepTheme, preview }, new Set([...trail, path]));
        const media = match[5].trim();
        return media ? '@media ' + media + ' {' + content + '}' : content;
      }
      if (preview && notoFont.test(path) && !local.has(path)) return 'url("' + location.origin + path + '")';
      const file = await readAsset(path, temporary);
      return 'url("' + (file ? await dataUrl(file) : '') + '")';
    });
    return cssMarkup(urls);
  }

  async function bundle(doc, sourcePath, options = {}) {
    const { temporary = false, keepTheme = false, onDisk = false } = options;
    const copy = doc.cloneNode(true);
    const base = sourcePath.startsWith('/') ? sourcePath : '/' + sourcePath;
    const chosen = doc.querySelector('meta[name="storyboard-template"]')?.content;
    const links = [...copy.querySelectorAll('link[rel~="stylesheet" i][href]')];
    const template = templates.find(item => item.id === chosen) ?? templates.find(item =>
      links.some(link => item.stylesheets.includes(pathFor(link.getAttribute('href'), base)?.split('/').at(-1))));

    const styleTags = [...copy.querySelectorAll('style')];
    await Promise.all(links.map(async link => {
      const path = resolve(link.getAttribute('href'), base, template);
      if (!path) {
        if (temporary) link.remove();
        return;
      }
      if (keepTheme && isPackaged(path)) {
        link.setAttribute('href', onDisk ? location.origin + path : path);
        return;
      }
      const sheet = copy.createElement('style');
      if (link.media) sheet.media = link.media;
      const file = await readAsset(path, temporary);
      if (!file) { link.remove(); return; }
      sheet.textContent = await css(await file.text(), path, template, options, new Set([path]));
      if (!temporary && isPackaged(path) && !local.has(path)) sheet.dataset.storyboardTheme = path;
      link.replaceWith(sheet);
    }));
    await Promise.all(styleTags.map(async tag => {
      const embedded = tag.dataset.storyboardTheme;
      if (keepTheme && styles.test(embedded ?? '') && isPackaged(embedded) && !local.has(embedded)) {
        const owner = templates.find(item => embedded.startsWith(item.theme));
        const canonical = await css(await (await get(embedded)).text(), embedded, owner, {}, new Set([embedded]));
        if (tag.textContent === canonical) {
          const link = copy.createElement('link');
          link.rel = 'stylesheet';
          link.setAttribute('href', onDisk ? location.origin + embedded : embedded);
          if (tag.media) link.media = tag.media;
          tag.replaceWith(link);
          return;
        }
      }
      tag.textContent = await css(tag.textContent, base, template, options);
    }));
    await Promise.all([...copy.querySelectorAll('[style]')].map(async node => {
      node.setAttribute('style', await css(node.getAttribute('style'), base, template, options));
    }));
    const embeds = [
      ...[...copy.querySelectorAll('img[src], source[src]')].map(node => [node, 'src']),
      ...[...copy.querySelectorAll('svg image')].flatMap(node => ['href', 'xlink:href'].map(attr => [node, attr])),
    ];
    await Promise.all(embeds.map(async ([node, attr]) => {
      const ref = node.getAttribute(attr);
      if (!ref || activeAsset.test(ref)) return;
      const path = resolve(ref, base, template);
      if (!path && temporary) node.removeAttribute(attr);
      if (!path) return;
      if (keepTheme && packaged.has(path)) {
        node.setAttribute(attr, onDisk ? location.origin + path : path);
        return;
      }
      const file = await readAsset(path, temporary);
      if (file) node.setAttribute(attr, await dataUrl(file));
      else node.removeAttribute(attr);
    }));
    if (temporary) copy.querySelectorAll('[srcset]').forEach(node => node.removeAttribute('srcset'));
    else if (!keepTheme) copy.querySelectorAll('script[src]').forEach(node => {
      if (/\/board-link\.js$/i.test('/' + node.getAttribute('src'))) node.remove();
    });
    return copy;
  }

  return { addFiles, bundle };
}
