const $ = id => document.getElementById(id);
const maxMarkdown = 12000;
const editableMetadata = new Set(['name', 'description']);

function foldLines(lines) {
  return lines.reduce((text, line, index) => {
    const previous = lines[index - 1];
    if (index === 0) return line;
    if (line && previous && !/^\s/.test(line) && !/^\s/.test(previous)) return text + ' ' + line;
    if (line && !previous) return text + line;
    return text + '\n' + line;
  }, '');
}

function readScalar(value, continuation) {
  const block = value.match(/^([>|])(?:(\d)([+-])?|([+-])(\d)?)?\s*(?:#.*)?$/);
  if (block) {
    const indents = continuation.filter(line => line.trim()).map(line => line.match(/^ */)[0].length);
    const indent = Number(block[2] || block[5]) || Math.min(...indents);
    const lines = continuation.map(line => line.slice(indent));
    return (block[1] === '|' ? lines.join('\n') : foldLines(lines)).trim();
  }

  const scalar = foldLines([value.startsWith('#') ? '' : value, ...continuation.map(line => line.trim())]).trim();
  const single = scalar.match(/^'((?:[^']|'')*)'\s*(?:#.*)?$/);
  if (single) return single[1].replaceAll("''", "'");
  const double = scalar.match(/^("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/);
  if (double) {
    try {
      return JSON.parse(double[1]);
    } catch {
      // YAML has additional escapes that JSON does not recognize.
      const named = { '0': '\0', a: '\x07', v: '\v', e: '\x1b', ' ': ' ', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' };
      return double[1].slice(1, -1).replace(/\\(x[\da-f]{2}|u[\da-f]{4}|U[\da-f]{8}|.)/gi, (match, escape) => {
        if (escape in named) return named[escape];
        if (escape.length > 1) {
          const point = parseInt(escape.slice(1), 16);
          return point <= 0x10ffff ? String.fromCodePoint(point) : match;
        }
        try {
          return JSON.parse('"' + match + '"');
        } catch {
          return match;
        }
      });
    }
  }
  return scalar.replace(/(^|\s)#.*$/, '').trimEnd();
}

// Read the two scalar fields used by the editor. Keep other frontmatter as text.
export function parseSkillMarkdown(raw) {
  const markdown = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const unset = { name: '', description: '', metadata: '' };
  const lines = markdown.split('\n');
  const end = /^---[ \t]*$/.test(lines[0]) ? lines.findIndex((line, index) => index > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(line)) : -1;
  if (end < 0) return { ...unset, markdown };

  const header = lines.slice(1, end);
  const entries = header.flatMap((line, index) => {
    const field = line.match(/^( *)([^\s:#].*?):(?:[ \t]+(.*)|$)/);
    return field ? [{ index, indent: field[1].length, key: field[2], value: field[3] ?? '' }] : [];
  });
  if (!entries.length) return { ...unset, markdown };
  const rootIndent = entries[0].indent;
  const root = entries.filter(field => field.indent === rootIndent);
  const metadata = header.slice(0, root[0].index);
  const fields = { ...unset, markdown: lines.slice(end + 1).join('\n') };
  for (const [index, entry] of root.entries()) {
    const key = readScalar(entry.key, []);
    const group = header.slice(entry.index, root[index + 1]?.index ?? end - 1);
    if (!editableMetadata.has(key)) {
      metadata.push(...group);
      continue;
    }
    const continuation = group.slice(1).filter(line => !/^ *#/.test(line) || line.match(/^ */)[0].length > rootIndent)
      .map(line => line.slice(rootIndent));
    fields[key] = readScalar(entry.value, continuation);
    metadata.push(...group.slice(1).filter(line => /^ *#/.test(line) && line.match(/^ */)[0].length <= rootIndent));
  }
  const prefix = ' '.repeat(rootIndent);
  fields.metadata = metadata.map(line => line.startsWith(prefix) ? line.slice(rootIndent) : line).join('\n').trimEnd();
  return fields;
}

export function serializeSkillMarkdown({ name, description, metadata, markdown }) {
  const quote = value => JSON.stringify(value).replace(/[\u0085\u2028\u2029]/g, character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
  const frontmatter = ['---', 'name: ' + quote(name), 'description: ' + quote(description)];
  if (metadata) frontmatter.push(metadata);
  return [...frontmatter, '---', markdown].join('\n');
}

export function setupSkills(api) {
  const dialog = $('skills-dialog');
  const name = $('skill-name');
  const description = $('skill-description');
  const markdown = $('skill-markdown');
  const status = $('skill-status');
  const editor = $('skill-editing');
  const state = $('skill-state');
  const sidebar = $('skill-list');
  const path = '/api/skills';
  const fields = [name, description, markdown];
  const read = () => ({ name: name.value.trim(), description: description.value.trim(), markdown: markdown.value });
  let current;
  let metadata = '';
  let snapshot;
  let records = [];
  let busy = false;

  function canDiscard() {
    const dirty = snapshot && Object.keys(snapshot).some(key => read()[key] !== snapshot[key]);
    return !busy && (editor.hidden || !dirty || window.confirm('保存していないスキルの変更を破棄しますか？'));
  }

  function report(action) {
    if (busy) return;
    busy = true;
    status.textContent = '';
    syncControls();
    return Promise.resolve().then(action).catch(error => {
      status.textContent = error.message;
    }).finally(() => {
      busy = false;
      syncControls();
    });
  }

  function syncControls() {
    fields.forEach(field => { field.readOnly = busy; });
    for (const id of ['save-skill', 'delete-skill', 'export-skill', 'new-skill', 'skill-file', 'close-skills']) {
      $(id).disabled = busy;
    }
    for (const button of sidebar.querySelectorAll('button')) {
      button.disabled = busy;
      button.setAttribute('aria-pressed', String(current?.id === button.dataset.skillId));
    }
    $('delete-skill').hidden = !current;
  }

  function showSkill(record, imported = false) {
    current = record?.id ? record : null;
    const values = parseSkillMarkdown(record?.markdown ?? '');
    metadata = values.metadata;
    name.value = record?.name || values.name;
    description.value = values.description;
    markdown.value = values.markdown;
    snapshot = imported ? { name: '', description: '', markdown: '' } : read();
    editor.hidden = record === undefined;
    state.hidden = !editor.hidden;
    $('skill-editor-title').textContent = current ? 'スキルを編集' : '新しいスキル';
    syncControls();
  }

  async function refreshList() {
    records = await api(path);
    sidebar.replaceChildren(...records.map(record => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'skill-row';
      row.dataset.skillId = record.id;
      row.textContent = record.name;
      row.addEventListener('click', () => {
        if (canDiscard()) report(async () => showSkill(await api(path + '/' + record.id)));
      });
      return row;
    }));
    syncControls();
  }

  $('skill-form').addEventListener('submit', event => {
    event.preventDefault();
    const values = read();
    if (!values.name || !values.markdown.trim()) return;
    report(async () => {
      const body = { name: values.name, markdown: serializeSkillMarkdown({ ...values, metadata }), revision: current?.revision };
      const saved = await api(current ? path + '/' + current.id : path, current ? 'PUT' : 'POST', body);
      showSkill(saved);
      await refreshList();
      status.textContent = 'スキルを保存しました。';
    });
  });
  $('new-skill').addEventListener('click', () => {
    if (!canDiscard()) return;
    showSkill(null);
    name.focus();
  });
  $('skill-file').addEventListener('change', event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file || !canDiscard()) return;
    report(async () => {
      if (file.size > 64 * 1024) throw new Error('読み込めるスキルは64 KBまでです。');
      const text = await file.text();
      if (parseSkillMarkdown(text).markdown.length > maxMarkdown) throw new Error('指示本文は12,000文字までです。');
      showSkill({ markdown: text }, true);
      name.focus();
    });
  });
  $('delete-skill').addEventListener('click', () => {
    if (!current || !window.confirm(current.name + ' を削除しますか？')) return;
    report(async () => {
      await api(path + '/' + current.id, 'DELETE');
      showSkill();
      await refreshList();
      if (records.length) showSkill(await api(path + '/' + records[0].id));
      status.textContent = 'スキルを削除しました。';
    });
  });
  $('export-skill').addEventListener('click', () => {
    if (!$('skill-form').reportValidity()) return;
    const content = serializeSkillMarkdown({ ...read(), metadata });
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'SKILL.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('close-skills').addEventListener('click', () => { if (canDiscard()) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (!canDiscard()) event.preventDefault(); });
  $('home-skills').addEventListener('click', () => {
    if (dialog.open) return;
    showSkill();
    sidebar.replaceChildren();
    dialog.showModal();
    report(async () => {
      await refreshList();
      if (records.length) showSkill(await api(path + '/' + records[0].id));
    });
  });
}
