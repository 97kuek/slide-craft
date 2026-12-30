import { toCanvas } from 'html-to-image';
import { PDFDocument } from 'pdf-lib';
import PptxGenJS from 'pptxgenjs';
import { percentage } from './chart-values.js';
import { createPreviewBuilder } from './document.js';

const width = 1280;
const height = 720;
const dpi = 96;
const pptxType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

function solidColor(value) {
  const match = /^rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)$/.exec(value);
  return match ? match.slice(1).map(number => Number(number).toString(16).padStart(2, '0')).join('').toUpperCase() : null;
}

function coordinates(box, origin) {
  const x = box.left - origin.left;
  const y = box.top - origin.top;
  if (x < -1 || y < -1 || !box.width || !box.height || x + box.width > width + 1 || y + box.height > height + 1) return null;
  return { x: Math.max(x, 0) / dpi, y: Math.max(y, 0) / dpi, w: box.width / dpi, h: box.height / dpi };
}

function editableText(slide, view) {
  const origin = slide.getBoundingClientRect();
  const texts = [];
  for (const element of slide.querySelectorAll('[data-storyboard-field], [data-slide-craft-chrome-text], .pptx-import .text-block')) {
    if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' || [...element.children].some(child => child.localName !== 'br') || !element.textContent.trim()) continue;
    const style = view.getComputedStyle(element);
    if (style.visibility !== 'visible' || style.writingMode !== 'horizontal-tb' || style.transform !== 'none' || style.opacity !== '1' || style.textShadow !== 'none') continue;
    const color = solidColor(style.color);
    if (!color) continue;
    const box = element.getBoundingClientRect();
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(element);
    const bounds = range.getBoundingClientRect();
    const position = coordinates(bounds, origin);
    if (!position || bounds.right > box.right + 3 || bounds.bottom > box.bottom + 3) continue;
    const scale = element.offsetHeight ? box.height / element.offsetHeight : 1;
    const fontSize = parseFloat(style.fontSize) * scale * 72 / dpi;
    if (!Number.isFinite(fontSize) || fontSize < 5) continue;
    const last = width / dpi - position.x;
    const leading = parseFloat(style.lineHeight) * scale * 72 / dpi;
    const options = {
      ...position, w: Math.min(last, position.w + .12), h: position.h + .04, fontSize, color,
      fontFace: style.fontFamily.split(',')[0].trim().replace(/^['"]|['"]$/g, ''),
      bold: Number(style.fontWeight) >= 600, italic: style.fontStyle === 'italic',
      margin: 0, valign: 'top', breakLine: false,
    };
    if (Number.isFinite(leading)) options.lineSpacing = leading;
    const value = (element.childElementCount
      ? [...element.childNodes].map(node => node.localName === 'br' ? '\n' : node.textContent).join('').split('\n').map(line => line.replace(/\s+/g, ' ').trim()).join('\n')
      : range.toString()).replace(/\u00a0/g, ' ');
    texts.push({ value, options, element });
  }
  for (const { element } of texts) element.style.setProperty('color', 'transparent', 'important');
  return texts;
}

function simpleShapes(slide, view, textElements) {
  const shapes = [];
  const origin = slide.getBoundingClientRect();
  for (const element of slide.querySelectorAll('div:empty, span:empty, div[data-storyboard-field], span[data-storyboard-field]')) {
    if (element.childElementCount || (element.textContent.trim() && !textElements.has(element))) continue;
    const style = view.getComputedStyle(element);
    const color = solidColor(style.backgroundColor);
    if (!color || style.backgroundImage !== 'none' || style.position !== 'absolute' ||
        style.visibility !== 'visible' || style.opacity !== '1' || style.transform !== 'none' ||
        style.borderRadius !== '0px' || style.borderTopWidth !== '0px' || style.borderRightWidth !== '0px' ||
        style.borderBottomWidth !== '0px' || style.borderLeftWidth !== '0px' || style.boxShadow !== 'none' ||
        ['::before', '::after'].some(part => !['none', 'normal'].includes(view.getComputedStyle(element, part).content))) continue;
    const box = element.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) continue;
    const position = coordinates(box, origin);
    if (!position) continue;
    // Keep layered shapes in the background image when they sit behind other content.
    const hit = slide.ownerDocument.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (hit !== element) continue;
    element.style.setProperty('visibility', 'hidden', 'important');
    shapes.push({ ...position, fill: { color }, line: { transparency: 100 } });
  }
  return shapes;
}

// Previewers that cannot draw a native Office chart use the same labels and data in a picture.
function chartPreview(labels, values, position, accent) {
  const canvas = document.createElement('canvas');
  const w = Math.max(1, Math.round(position.w * dpi));
  const h = Math.max(1, Math.round(position.h * dpi));
  canvas.width = w * 2;
  canvas.height = h * 2;
  const context = canvas.getContext('2d');
  context.scale(2, 2);
  const rowHeight = h / labels.length;
  const size = Math.max(10, Math.min(27, rowHeight * .38, w * .055));
  context.font = '600 ' + size + 'px system-ui, sans-serif';
  context.textBaseline = 'middle';
  const left = Math.min(w * .33, Math.max(size * 2, ...labels.map(label => context.measureText(label).width)) + size * .6);
  const right = w - Math.min(w * .28, size * 3.8);
  const barWidth = Math.max(1, right - left);
  labels.forEach((label, i) => {
    const y = (i + .5) * rowHeight;
    context.fillStyle = '#282338';
    context.fillText(label, 0, y, Math.max(1, left - size * .4));
    const value = values[i];
    const thickness = Math.min(rowHeight * .55, size * 1.1);
    context.fillStyle = '#eeedf1';
    context.fillRect(left, y - thickness / 2, barWidth, thickness);
    context.fillStyle = accent;
    if (value != null) context.fillRect(left, y - thickness / 2, barWidth * value / 100, thickness);
    context.fillText(value == null ? '未集計' : value + '%', right + size * .25, y, Math.max(1, w - right - size * .25));
  });
  return canvas.toDataURL('image/png');
}

function nativeObjects(slide, view) {
  const origin = slide.getBoundingClientRect();
  const objects = [];
  for (const table of slide.querySelectorAll('table.mock-table, table.sc-table')) {
    const rows = [...table.rows];
    if (!rows.length || !rows[0].cells.length || rows.some(row => row.cells.length !== rows[0].cells.length ||
        [...row.cells].some(cell => cell.colSpan !== 1 || cell.rowSpan !== 1 || cell.querySelector('img,svg,table')))) continue;
    const first = rows[0].getBoundingClientRect();
    const last = rows.at(-1).getBoundingClientRect();
    const position = coordinates(new DOMRect(first.x, first.y, first.width, last.bottom - first.top), origin);
    if (!position) continue;
    const values = rows.map(row => [...row.cells].map(cell => {
      const css = view.getComputedStyle(cell);
      return { text: cell.innerText.trim(), options: {
        color: solidColor(css.color) || '312C40', bold: Number(css.fontWeight) >= 600,
        fontFace: css.fontFamily.split(',')[0].replace(/["']/g, ''),
        fontSize: parseFloat(css.fontSize) * 72 / dpi,
        fill: solidColor(css.backgroundColor) ? { color: solidColor(css.backgroundColor) } : undefined,
        margin: ['Top', 'Right', 'Bottom', 'Left'].map(edge => parseFloat(css['padding' + edge]) / dpi),
        align: ['right', 'center'].includes(css.textAlign) ? css.textAlign : 'left',
      } };
    }));
    objects.push({ kind: 'table', values, options: { ...position, autoPage: false,
      colW: [...rows[0].cells].map(cell => cell.getBoundingClientRect().width / dpi),
      rowH: rows.map(row => row.getBoundingClientRect().height / dpi),
      border: [{ type: 'none' }, { type: 'none' }, { type: 'solid', pt: .5, color: 'CCCCCC' }, { type: 'none' }],
    } });
    // The caption stays at its original location.
    table.style.visibility = 'hidden';
    if (table.caption) table.caption.style.visibility = 'visible';
    // Collapsed cell borders can still paint in the rasterized background.
    for (const row of rows) for (const cell of row.cells) cell.style.borderColor = 'transparent';
  }
  for (const figure of slide.querySelectorAll('figure')) {
    const band = figure.querySelector('.mock-time-bar');
    const rows = [...figure.querySelectorAll('.sc-bar-row, .mock-bars label:has(meter), .mock-pending-row, :scope > label:has(meter)')];
    if (!rows.length && !band) continue;
    const chartArea = band ? figure.querySelector('.mock-time-legend') ?? band : rows[0];
    const first = chartArea.getBoundingClientRect();
    const last = figure.getBoundingClientRect();
    const position = coordinates(new DOMRect(last.x, first.y, last.width, last.bottom - first.y), origin);
    if (!position) continue;
    const labels = [];
    const values = [];
    for (const row of band ? [figure] : rows) {
      const legacyLabel = row.querySelector('.mock-time-segment span') ??
        (row.matches('.mock-pending-row') ? row.firstElementChild : null);
      const label = row.querySelector('[data-sc-label]')?.textContent ?? legacyLabel?.textContent ??
        row.firstChild?.textContent;
      labels.push(label?.trim() || '割合');
      const text = row.querySelector('[data-sc-number],.mock-time-segment strong')?.textContent ??
        row.querySelector('meter')?.getAttribute('value') ?? '—';
      values.push(percentage(text));
    }
    if (values.includes(undefined)) continue;
    const name = figure.querySelector('figcaption')?.textContent.trim() || '割合';
    const ink = view.getComputedStyle(figure).getPropertyValue('--sc-accent').trim();
    const accent = /^#[\da-f]{6}$/i.test(ink) ? ink : '#5636AD';
    objects.push({ kind: 'chart', preview: chartPreview(labels, values, position, accent), position, data: [{ name, labels,
      // Preserve zero separately from a blank Excel cell in PptxGenJS.
      values: values.map(value => value === null ? null : String(value / 100)) }],
      options: { ...position, barDir: 'bar', barGrouping: 'clustered', showLegend: false,
        catAxisOrientation: 'maxMin', catAxisLabelFontSize: 14, valAxisMinVal: 0, valAxisMaxVal: 1,
        valAxisMajorUnit: .25, valAxisLabelFormatCode: '0%', showValue: true, dataLabelFormatCode: '0.##%',
        dataLabelPosition: 'outEnd', dataLabelFormatColor: '332A46', showCatName: false,
        chartColors: [accent.slice(1)],
        showTitle: false,
      } });
    for (const child of figure.children) if (child.tagName !== 'FIGCAPTION') child.style.visibility = 'hidden';
  }
  return objects;
}

async function capture(frame, build, index, editable) {
  const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
  frame.srcdoc = build(index);
  await loaded;
  const doc = frame.contentDocument;
  const slide = doc.querySelector('section.slide');
  await Promise.all([doc.fonts.ready, ...[...slide.querySelectorAll('img')].map(img => img.decode().catch(() => {}))]);
  const objects = editable ? nativeObjects(slide, frame.contentWindow) : [];
  const texts = editable ? editableText(slide, frame.contentWindow) : [];
  const shapes = editable ? simpleShapes(slide, frame.contentWindow, new Set(texts.map(text => text.element))) : [];
  // html-to-image draws the slide without its .deck parent, so CSS page counters would restart at 1.
  // Move the deck's counter reset onto the slide itself; a reset applies before the slide's own increment.
  const view = frame.contentWindow;
  const outer = slide.parentElement ? view.getComputedStyle(slide.parentElement).counterReset : 'none';
  const own = view.getComputedStyle(slide).counterReset;
  if (outer !== 'none') slide.style.setProperty('counter-reset', own === 'none' ? outer : outer + ' ' + own, 'important');
  // html-to-image paints backgroundColor over the slide's own background, so keep a solid slide color (a purple cover, for example).
  const backgroundColor = view.getComputedStyle(slide).backgroundColor;
  const canvas = await toCanvas(slide, {
    width, height, pixelRatio: 1.25, backgroundColor: solidColor(backgroundColor) ? backgroundColor : '#ffffff', skipFonts: true,
  });
  const data = canvas.toDataURL('image/jpeg', .94);
  canvas.width = canvas.height = 0;
  return { data, shapes, texts, objects };
}

export async function exportSlides(document, slideCount, format, reportProgress) {
  const frame = window.document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.inert = true;
  Object.assign(frame.style, { position: 'fixed', left: '-200vw', top: '0', width: width + 'px', height: height + 'px', border: '0' });
  window.document.body.append(frame);
  const build = createPreviewBuilder(document, { editing: false });
  try {
    if (format === 'pdf') {
      const pdf = await PDFDocument.create();
      for (let index = 0; index < slideCount; index++) {
        reportProgress(index + 1, slideCount);
        const { data } = await capture(frame, build, index, false);
        const image = await pdf.embedJpg(data);
        const page = pdf.addPage([960, 540]);
        page.drawImage(image, { x: 0, y: 0, width: 960, height: 540 });
      }
      return new Blob([await pdf.save()], { type: 'application/pdf' });
    }
    const pptx = new PptxGenJS();
    pptx.defineLayout({ name: 'SLIDE-CRAFT', width: width / dpi, height: height / dpi });
    pptx.layout = 'SLIDE-CRAFT';
    for (let index = 0; index < slideCount; index++) {
      reportProgress(index + 1, slideCount);
      const { data, shapes, texts, objects } = await capture(frame, build, index, true);
      const slide = pptx.addSlide();
      slide.addImage({ data, x: 0, y: 0, w: width / dpi, h: height / dpi });
      for (const object of objects) {
        if (object.kind === 'table') slide.addTable(object.values, object.options);
        else {
          slide.addImage({ data: object.preview, ...object.position, objectName: 'Slide Craft chart preview' });
          slide.addChart(pptx.ChartType.bar, object.data, object.options);
        }
      }
      for (const shape of shapes) slide.addShape(pptx.ShapeType.rect, shape);
      for (const { value, options } of texts) slide.addText(value, options);
    }
    const data = await pptx.write({ outputType: 'arraybuffer' });
    const { repackGeneratedPowerPoint } = await import('./pptx-import.js');
    return new Blob([repackGeneratedPowerPoint(data)], { type: pptxType });
  } finally {
    frame.remove();
  }
}
