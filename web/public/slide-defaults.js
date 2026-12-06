export const slideFonts = [
  { id: 'template', label: 'テンプレートの既定' },
  { id: 'noto-sans-jp', label: 'Noto Sans JP', family: '"Noto Sans JP", "Hiragino Sans", "Yu Gothic", sans-serif' },
  { id: 'gothic', label: 'ゴシック体', family: '"Yu Gothic", "Hiragino Sans", "Noto Sans JP", sans-serif' },
  { id: 'mincho', label: '明朝体', family: '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif' },
];

export function applySlideFont(document, id) {
  const font = slideFonts.find(item => item.id === id);
  if (!font?.family) return;
  // Remember the choice in the HTML so reloads and exports use the same font.
  document.body.style.fontFamily = font.family;
  if (id === 'noto-sans-jp' && document.querySelector('meta[name="storyboard-template"]')?.content !== 'neoai') {
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.setAttribute('href', '/fonts/noto-sans-jp/index.css');
    document.head.append(stylesheet);
  }
}
