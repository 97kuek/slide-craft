// Convert computed CSS colors (including color-mix) to sRGB before comparing text and background.
const colors = new Map();
const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
function rgba(css) {
  if (!colors.has(css)) {
    if (colors.size > 512) colors.clear();
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = css;
    context.fillRect(0, 0, 1, 1);
    colors.set(css, [...context.getImageData(0, 0, 1, 1).data]);
  }
  return colors.get(css);
}
function over(foreground, background) {
  const alpha = foreground[3] / 255;
  return background.map((channel, i) => foreground[i] * alpha + channel * (1 - alpha));
}
function luminance(channels) {
  const [r, g, b] = channels.map(channel => {
    const x = channel / 255;
    return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
  });
  return .2126 * r + .7152 * g + .0722 * b;
}

export function pageIssues(slide) {
  const issues = [];
  const view = slide.ownerDocument.defaultView;
  const bounds = slide.getBoundingClientRect();
  if (!bounds.width) return issues;
  const styles = new Map();
  function style(node) {
    if (!styles.has(node)) styles.set(node, view.getComputedStyle(node));
    return styles.get(node);
  }
  const backgrounds = new Map();
  function background(node) {
    if (!node) return [255, 255, 255];
    if (backgrounds.has(node)) return backgrounds.get(node);
    const css = style(node);
    const fill = rgba(css.backgroundColor);
    let result = null;
    if (css.backgroundImage === 'none') {
      if (fill[3] === 255) result = fill.slice(0, 3);
      else {
        const parent = background(node.parentElement);
        if (parent) result = over(fill, parent);
      }
    }
    backgrounds.set(node, result);
    return result;
  }
  const overflow = [slide, ...slide.querySelectorAll('[data-slide-craft-slot], [data-slide-craft-part]')].some(node =>
    node.clientWidth && (node.scrollWidth > node.clientWidth + 3 || node.scrollHeight > node.clientHeight + 3));
  if (overflow) issues.push('枠からはみ出しています');
  const walker = slide.ownerDocument.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
  let lowContrast = false;
  let outside = false;
  while (walker.nextNode()) {
    const text = walker.currentNode;
    const node = text.parentElement;
    if (!text.textContent.trim() || node.closest('style,script,svg,meter,[hidden]') || !node.getClientRects().length) continue;
    const css = style(node);
    if (css.visibility !== 'visible') continue;
    const range = slide.ownerDocument.createRange();
    range.selectNodeContents(text);
    const rect = range.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    outside ||= rect.left < bounds.left - 3 || rect.right > bounds.right + 3 ||
      rect.top < bounds.top - 3 || rect.bottom > bounds.bottom + 3;
    if (lowContrast) continue;
    const bg = background(node);
    if (!bg) continue;
    const ink = luminance(over(rgba(css.color), bg));
    const paper = luminance(bg);
    const ratio = (Math.max(ink, paper) + .05) / (Math.min(ink, paper) + .05);
    const size = parseFloat(css.fontSize);
    lowContrast = ratio < (size >= 24 || (size >= 18.66 && Number(css.fontWeight) >= 700) ? 3 : 4.5);
  }
  if (outside && !overflow) issues.push('文字がページ外にあります');
  if (lowContrast) issues.push('文字色が背景に近すぎます');
  return issues;
}
