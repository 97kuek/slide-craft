const defaults = {
  background: '#ffffff', text: '#211d33', accent: '#5636ad',
  font: 'system', textSize: 100, padding: 64, radius: 8,
};

const fonts = {
  system: 'system-ui, sans-serif',
  noto: '"Noto Sans JP", sans-serif',
  serif: '"Hiragino Mincho ProN", "Yu Mincho", serif',
};
const ranges = {
  textSize: { min: 75, max: 130, presets: { compact: 82, standard: 100, large: 120 } },
  padding: { min: 32, max: 96, presets: { compact: 40, standard: 64, spacious: 88 } },
  radius: { min: 0, max: 24, presets: { square: 0, standard: 8, round: 18 } },
};

const themeSelector = 'style[data-slide-craft-theme]';
const fontSelector = 'link[data-slide-craft-font]';
const choose = (choices, value, fallback) => Object.hasOwn(choices, value) ? value : fallback;
function readRange(key, value) {
  const { min, max, presets } = ranges[key];
  if (Object.hasOwn(presets, value)) return presets[value];
  const number = value && Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.round(number))) : defaults[key];
}
const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value ?? '') ? value : fallback;

export function readTemplateTheme(document) {
  const values = document.head.querySelector(themeSelector)?.dataset ?? {};
  return {
    background: color(values.background, defaults.background),
    text: color(values.text, defaults.text),
    accent: color(values.accent, defaults.accent),
    font: choose(fonts, values.font, defaults.font),
    textSize: readRange('textSize', values.textSize),
    padding: readRange('padding', values.padding),
    radius: readRange('radius', values.radius),
  };
}

export function setTemplateTheme(document, changes) {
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
  const [titleSize, messageSize, bodySize] = [42, 26, 20].map(size => Math.round(size * values.textSize / 100));
  const { padding, radius } = values;
  const gap = Math.round(18 + (padding - 64) / 3);
  style.textContent = `
section.slide{--sc-accent:${values.accent};--sc-space:${gap}px;--sc-radius:${radius}px;--sc-heading-size:${titleSize}px;
background-color:${values.background};color:${values.text};font-family:${fonts[values.font]};font-size:${bodySize}px;padding:${padding}px}
section.slide :is(.ttl,.big,.st){font-size:${titleSize}px}
section.slide .lead{font-size:${messageSize}px;margin-top:var(--sc-space)}
section.slide .body{margin-top:var(--sc-space)}
`.trim();
  return style;
}
