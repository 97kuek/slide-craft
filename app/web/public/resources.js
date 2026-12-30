const virtualOrigin = 'https://local-file.invalid';
const activeAsset = /^(?:data:|#)/i;
const picture = /\.(?:png|jpe?g|gif|webp|svg|avif|ico|bmp|woff2?|ttf|otf)$/i;
const styles = /\.css$/i;
const sourceAsset = /^\/api\/source-assets\/[0-9a-f]{16}\//;

function canReadSource(path) {
  return sourceAsset.test(path) && (picture.test(path) || styles.test(path) || /\.otf$/i.test(path));
}
const notoFont = /^\/fonts\/noto-sans-jp\/(?:index\.css|files\/noto-sans-jp-[a-z0-9-]+\.woff2)$/;
const oldNotoStylesheet = /^https:\/\/fonts\.googleapis\.com\/css2\?family=Noto\+Sans\+JP(?:[&:]|$)/i;
const missingAsset = ref => new Error('素材を読み込めません。HTMLと素材を含むフォルダを選んでください。 ' + ref.slice(0, 150));
const stylesheetPath = ref => oldNotoStylesheet.test(ref) ? '/fonts/noto-sans-jp/index.css' : null;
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

export function dataUrl(blob) {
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

  function addFiles(files, { stripFolder = false } = {}) {
    for (const file of files) {
      if (file.size > 8 * 1024 * 1024 || !(picture.test(file.name) || styles.test(file.name))) continue;
      const path = file.webkitRelativePath;
      local.set('/' + (path && stripFolder ? path.slice(path.indexOf('/') + 1) : path || file.name), file);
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

  async function css(text, base, template, { temporary, keepTheme, preview, strict } = {}, trail = new Set()) {
    const urls = await replaceAsync(text, /\/\*[\s\S]*?\*\/|(@import\s+(?:url\(\s*)?)(?:"([^"]+)"|'([^']+)'|([^\s;)]+))\s*\)?([^;]*);|url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, async match => {
      if (match[0].startsWith('/*')) return match[0];
      const imported = !!match[1];
      const ref = (match[2] ?? match[3] ?? match[4] ?? match[6] ?? match[7] ?? match[8] ?? '').trim();
      if (!ref || activeAsset.test(ref)) return match[0];
      const path = (imported && stylesheetPath(ref)) || resolve(ref, base, template);
      if (!path) {
        if (strict) throw missingAsset(ref);
        return temporary ? (imported ? '' : 'url("")') : match[0];
      }
      if (keepTheme && isPackaged(path)) {
        const url = preview ? location.origin + path : path;
        return imported ? '@import url("' + url + '")' + match[5] + ';' : 'url("' + url + '")';
      }
      if (imported) {
        if (trail.has(path) || trail.size > 12 || !styles.test(path)) return '';
        const file = await readAsset(path, temporary);
        if (!file) return '';
        const content = await css(await file.text(), path, template, { temporary, keepTheme, preview, strict }, new Set([...trail, path]));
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
    const { temporary = false, keepTheme = false, onDisk = false, strict = false } = options;
    const copy = doc.cloneNode(true);
    const base = sourcePath.startsWith('/') ? sourcePath : '/' + sourcePath;
    const chosen = doc.querySelector('meta[name="storyboard-template"]')?.content;
    const links = [...copy.querySelectorAll('link[rel~="stylesheet" i][href]')];
    const template = templates.find(item => item.id === chosen) ?? templates.find(item =>
      links.some(link => item.stylesheets.includes(pathFor(link.getAttribute('href'), base)?.split('/').at(-1))));

    const styleTags = [...copy.querySelectorAll('style')];
    await Promise.all(links.map(async link => {
      const ref = link.getAttribute('href');
      const path = stylesheetPath(ref) || resolve(ref, base, template);
      if (!path) {
        if (strict && ref && !activeAsset.test(ref)) throw missingAsset(ref);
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
    async function imageUrl(ref) {
      if (!ref || activeAsset.test(ref)) return ref;
      const path = resolve(ref, base, template);
      if (!path) {
        if (strict) throw missingAsset(ref);
        return temporary ? null : ref;
      }
      if (keepTheme && packaged.has(path)) return onDisk ? location.origin + path : path;
      const file = await readAsset(path, temporary);
      return file ? dataUrl(file) : null;
    }

    const embeds = [
      ...[...copy.querySelectorAll('img[src], source[src]')].map(node => [node, 'src']),
      ...[...copy.querySelectorAll('svg image')].flatMap(node => ['href', 'xlink:href'].map(attr => [node, attr])),
    ];
    await Promise.all(embeds.map(async ([node, attr]) => {
      const ref = await imageUrl(node.getAttribute(attr));
      if (ref) node.setAttribute(attr, ref);
      else node.removeAttribute(attr);
    }));
    await Promise.all([...copy.querySelectorAll('img[srcset], source[srcset]')].map(async node => {
      const candidates = node.getAttribute('srcset').matchAll(/(data:[^\s]+|[^,\s]+)(?:(?<![,])\s+([^,]+))?/gi);
      const sources = await Promise.all([...candidates].map(async ([, url, descriptor = '']) => {
        const ref = await imageUrl(url.replace(/,+$/, ''));
        return ref ? (ref + ' ' + descriptor).trim() : '';
      }));
      const value = sources.filter(Boolean).join(', ');
      if (value) node.setAttribute('srcset', value);
      else node.removeAttribute('srcset');
    }));
    if (!temporary && !keepTheme) copy.querySelectorAll('script[src]').forEach(node => {
      if (/\/board-link\.js$/i.test('/' + node.getAttribute('src'))) node.remove();
    });
    return copy;
  }

  return { addFiles, bundle };
}
