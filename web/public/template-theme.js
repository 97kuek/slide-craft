import { openDocument, serialize } from './document.js';

const defaults = {
  background: '#ffffff', text: '#211d33', accent: '#5636ad',
  font: 'system', textSize: 'standard', padding: 'standard', radius: 'standard',
};

const fonts = {
  system: 'system-ui, sans-serif',
  noto: '"Noto Sans JP", sans-serif',
  serif: '"Hiragino Mincho ProN", "Yu Mincho", serif',
};
const sizes = {
  compact: [34, 21, 17], standard: [42, 26, 20], large: [50, 32, 24],
};
const spacing = { compact: [40, 12], standard: [64, 18], spacious: [88, 26] };
const radii = { square: 0, standard: 8, round: 18 };

const themeSelector = 'style[data-slide-craft-theme]';
const fontSelector = 'link[data-slide-craft-font]';
const choose = (choices, value, fallback) => Object.hasOwn(choices, value) ? value : fallback;
const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value ?? '') ? value : fallback;

export function readTemplateTheme(document) {
  const values = document.head.querySelector(themeSelector)?.dataset ?? {};
  return {
    background: color(values.background, defaults.background),
    text: color(values.text, defaults.text),
    accent: color(values.accent, defaults.accent),
    font: choose(fonts, values.font, defaults.font),
    textSize: choose(sizes, values.textSize, defaults.textSize),
    padding: choose(spacing, values.padding, defaults.padding),
    radius: choose(radii, values.radius, defaults.radius),
  };
}

export function setTemplateTheme(html, changes) {
  const { document } = openDocument(html);
  const style = document.head.querySelector(themeSelector) ?? document.createElement('style');
  Object.assign(style.dataset, readTemplateTheme(document), changes);
  style.setAttribute('data-slide-craft-theme', '');
  document.head.append(style);
  const values = readTemplateTheme(document);
  const font = document.head.querySelector(fontSelector);
  if (values.font === 'noto' && !font) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/fonts/noto-sans-jp/index.css';
    link.setAttribute('data-slide-craft-font', '');
    style.before(link);
  } else if (values.font !== 'noto') {
    font?.remove();
  }
  const [titleSize, messageSize, bodySize] = sizes[values.textSize];
  const [padding, gap] = spacing[values.padding];
  style.textContent = `
section.slide{--sc-accent:${values.accent};--sc-space:${gap}px;--sc-radius:${radii[values.radius]}px;
background-color:${values.background};color:${values.text};font-family:${fonts[values.font]};font-size:${bodySize}px;padding:${padding}px}
section.slide :is(.ttl,.big,.st){font-size:${titleSize}px}
section.slide .lead{font-size:${messageSize}px;margin-top:var(--sc-space)}
section.slide .body{margin-top:var(--sc-space)}
`.trim();
  return serialize(document);
}
