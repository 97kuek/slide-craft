import { openDocument, serialize } from './document.js';

// Compare editable projections so legacy HTML and managed decks use the same page boundaries.
function parts(html) {
  const { document, slides } = openDocument(html, { direct: true });
  const pages = slides.map(slide => slide.outerHTML);
  const identifiers = slides.map(slide => slide.dataset.legacyId || slide.id || null);
  const slots = slides.map(slide => {
    const marker = document.createComment('slide-craft:merge-slot');
    slide.replaceWith(marker);
    return marker;
  });
  return { document, pages, slots, identifiers, shell: serialize(document) };
}

function choose(base, mine, disk, label, conflicts) {
  if (mine === base || mine === disk) return () => disk;
  if (disk === base) return () => mine;
  const conflict = { label, mine, disk };
  conflicts.push(conflict);
  return choices => choices.get(conflict) === 'mine' ? mine : disk;
}

export function compareEdits(baseHtml, mineHtml, diskHtml) {
  const [base, mine, disk] = [baseHtml, mineHtml, diskHtml].map(parts);
  const conflicts = [];
  const positions = new Map(base.pages.map((html, index) => [html, index]));
  function structureChanged(side) {
    if (side.pages.length !== base.pages.length) return true;
    return side.pages.some((html, i) => side.identifiers[i] !== base.identifiers[i] ||
      (html !== base.pages[i] && positions.has(html) && positions.get(html) !== i));
  }
  if (structureChanged(mine) || structureChanged(disk)) {
    const pick = choose(baseHtml, mineHtml, diskHtml, 'ページ構成を含む資料全体', conflicts);
    return { conflicts, resolve: pick };
  }
  const shell = choose(base.shell, mine.shell, disk.shell, 'ページ外のHTML・書式', conflicts);
  const pages = base.pages.map((html, i) => choose(html, mine.pages[i], disk.pages[i], (i + 1) + '枚目', conflicts));
  return {
    conflicts,
    resolve(choices) {
      const output = shell(choices) === mine.shell ? mine : disk;
      output.slots.forEach((slot, i) => {
        const template = output.document.createElement('template');
        template.innerHTML = pages[i](choices);
        slot.replaceWith(template.content);
      });
      return serialize(output.document);
    },
  };
}

export function resolveConflicts(conflicts) {
  const dialog = document.getElementById('merge-dialog');
  const form = dialog.querySelector('form');
  const list = dialog.querySelector('.merge-list');
  list.replaceChildren();
  for (const [index, item] of conflicts.entries()) {
    const field = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = item.label;
    field.append(legend);
    const readable = html => {
      const template = document.createElement('template');
      template.innerHTML = html;
      template.content.querySelectorAll('script,style').forEach(node => node.remove());
      return template.content.textContent.trim().replace(/\s+/g, ' ');
    };
    const useMarkup = readable(item.mine) === readable(item.disk) || item.label.includes('HTML');
    for (const [key, title] of [['mine', 'ブラウザの編集'], ['disk', 'ファイルの編集']]) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'part-' + index;
      input.value = key;
      input.required = true;
      const preview = document.createElement('pre');
      const value = useMarkup ? item[key] : readable(item[key]);
      const otherHtml = key === 'mine' ? item.disk : item.mine;
      const other = useMarkup ? otherHtml : readable(otherHtml);
      let start = 0;
      let end = 0;
      while (start < value.length && value[start] === other[start]) start++;
      while (end < Math.min(value.length, other.length) - start && value.at(-1-end) === other.at(-1-end)) end++;
      const difference = document.createElement('mark');
      difference.textContent = value.slice(start, value.length - end);
      preview.append(value.slice(0, start), difference, value.slice(value.length - end));
      label.append(input, title, preview);
      field.append(label);
    }
    list.append(field);
  }
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => {
    if (dialog.returnValue !== 'apply') return resolve(null);
    const values = new FormData(form);
    resolve(new Map(conflicts.map((item, i) => [item, values.get('part-' + i)])));
  }, { once: true }));
}
