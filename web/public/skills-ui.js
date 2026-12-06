const $ = id => document.getElementById(id);

function importedName(markdown, filename) {
  const frontmatter = markdown.match(/^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)(?=\r?\n|$)/);
  const named = frontmatter?.[1].match(/^name:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, '');
  const heading = markdown.match(/^#\s+(.+)$/m)?.[1].trim();
  return (named || heading || filename.replace(/\.[^.]+$/, '')).slice(0, 80);
}

export function setupSkills(api) {
  const dialog = $('skills-dialog');
  const name = $('skill-name');
  const markdown = $('skill-markdown');
  const status = $('skill-status');
  const proposal = $('skill-proposal');
  let current = null;
  let snapshot = { name: '', markdown: '' };
  let version = 0;
  let busy = false;

  const read = () => ({ name: name.value.trim(), markdown: markdown.value });

  function dirty() {
    const values = read();
    return snapshot.name !== values.name || snapshot.markdown !== values.markdown;
  }

  function canDiscard() {
    return !busy && (!dirty() || window.confirm('保存していないスキルの変更を破棄しますか？'));
  }

  function report(action) {
    return Promise.resolve().then(action).catch(error => { status.textContent = error.message; });
  }

  function showDraft(skill = null, imported = false) {
    current = skill?.id ? { id: skill.id, revision: skill.revision } : null;
    name.value = skill?.name ?? '';
    markdown.value = skill?.markdown ?? '';
    snapshot = imported ? { name: '', markdown: '' } : read();
    $('skill-instruction').value = '';
    $('delete-skill').hidden = !current;
    proposal.hidden = true;
    status.textContent = '';
    version++;
    for (const row of $('skill-list').querySelectorAll('button[data-skill-id]')) {
      row.setAttribute('aria-pressed', String(row.dataset.skillId === current?.id));
    }
  }

  async function refreshSkills() {
    const skills = await api('/api/skills');
    const list = $('skill-list');
    const rows = skills.map(skill => {
      const button = document.createElement('button');
      button.className = 'skill-row';
      button.type = 'button';
      button.dataset.skillId = skill.id;
      button.textContent = skill.name;
      button.setAttribute('aria-pressed', String(skill.id === current?.id));
      button.addEventListener('click', () => report(async () => {
        if (!canDiscard()) return;
        const record = await api('/api/skills/' + skill.id);
        showDraft(record);
      }));
      return button;
    });
    if (rows.length) list.replaceChildren(...rows);
    else {
      const empty = document.createElement('p');
      empty.className = 'note';
      empty.textContent = '保存したスキルがここに表示されます。';
      list.replaceChildren(empty);
    }
  }

  async function save(message = 'スキルを保存しました。') {
    const body = read();
    if (!body.name || !body.markdown.trim()) throw new Error('スキル名とMarkdownを入力してください。');
    const picked = current;
    const request = picked ? '/api/skills/' + picked.id : '/api/skills';
    await exclusive(async () => {
      const saved = await api(request, picked ? 'PUT' : 'POST', { ...body, revision: picked?.revision });
      current = saved;
      snapshot = body;
      $('delete-skill').hidden = false;
      proposal.hidden = true;
      await refreshSkills();
      status.textContent = message;
    });
  }

  async function exclusive(action) {
    if (busy) return;
    busy = true;
    for (const id of ['save-skill', 'delete-skill', 'apply-skill-change', 'request-skill-change', 'new-skill']) $(id).disabled = true;
    status.textContent = '処理中…';
    try {
      await action();
    } finally {
      busy = false;
      for (const id of ['save-skill', 'delete-skill', 'apply-skill-change', 'request-skill-change', 'new-skill']) $(id).disabled = false;
    }
  }

  async function revise() {
    const body = read();
    const instruction = $('skill-instruction').value.trim();
    if (!body.name || !body.markdown.trim() || !instruction) {
      throw new Error('スキル名、Markdown、AIへの修正指示を入力してください。');
    }
    const revision = version;
    proposal.hidden = true;
    await exclusive(async () => {
      const result = await api('/api/skills/suggest', 'POST', { ...body, instruction });
      if (version !== revision) {
        status.textContent = '文章が変わりました。現在の内容で、もう一度依頼してください。';
        return;
      }
      if (result.markdown === body.markdown) {
        status.textContent = '変更案はありません。';
        return;
      }
      $('skill-original').value = body.markdown;
      $('skill-revision').value = result.markdown;
      status.textContent = '修正案を作成しました。';
      proposal.hidden = false;
    });
  }

  for (const field of [name, markdown, $('skill-instruction')]) {
    field.addEventListener('input', () => { version++; proposal.hidden = true; });
  }
  $('new-skill').addEventListener('click', () => {
    if (canDiscard()) {
      showDraft();
      name.focus();
    }
  });
  $('skill-file').addEventListener('change', event => report(async () => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file || !canDiscard()) return;
    if (file.size > 48000) throw new Error('12,000文字以内のMarkdownを選んでください。');
    const raw = await file.text();
    if (raw.length > 12000 || !raw.trim()) throw new Error('本文がある12,000文字以内のMarkdownを選んでください。');
    showDraft({ name: importedName(raw, file.name), markdown: raw }, true);
    status.textContent = '読み込みました。名前と内容を確認して保存してください。';
  }));
  $('skill-form').addEventListener('submit', event => {
    event.preventDefault();
    report(() => save());
  });
  $('delete-skill').addEventListener('click', () => report(() => exclusive(async () => {
    if (!current) return;
    if (!window.confirm('「' + name.value + '」を削除しますか？')) {
      status.textContent = '';
      return;
    }
    await api('/api/skills/' + current.id, 'DELETE');
    showDraft();
    await refreshSkills();
    status.textContent = 'スキルを削除しました。';
  })));
  $('request-skill-change').addEventListener('click', () => report(revise));
  $('apply-skill-change').addEventListener('click', () => report(async () => {
    if (proposal.hidden || busy) return;
    markdown.value = $('skill-revision').value;
    version++;
    proposal.hidden = true;
    await save('修正案を適用して保存しました。');
  }));
  $('dismiss-skill-change').addEventListener('click', () => { proposal.hidden = true; status.textContent = ''; });
  $('close-skills').addEventListener('click', () => { if (canDiscard()) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (!canDiscard()) event.preventDefault(); });

  function open() {
    showDraft();
    dialog.showModal();
    report(refreshSkills);
  }
  $('home-skills').addEventListener('click', open);
  $('editor-skills').addEventListener('click', open);
}
