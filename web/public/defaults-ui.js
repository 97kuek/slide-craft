import { slideFonts } from './slide-defaults.js';

const defaultsPath = '/api/slide-defaults';
const $ = id => document.getElementById(id);

export function setupSlideDefaults(api) {
  const dialog = $('defaults-dialog');
  const form = $('defaults-form');
  const font = $('default-font');
  const status = $('defaults-status');
  const save = $('save-defaults');
  const reload = $('reload-defaults');
  const close = $('close-defaults');
  let saving = false;

  font.replaceChildren(...slideFonts.map(option => new Option(option.label, option.id)));

  async function load() {
    status.textContent = '設定を読み込んでいます…';
    form.hidden = true;
    reload.hidden = true;
    try {
      const defaults = await api(defaultsPath);
      font.value = defaults.font;
      status.textContent = '';
      form.hidden = false;
    } catch (error) {
      status.textContent = error.message;
      reload.hidden = false;
    }
  }

  $('open-defaults').addEventListener('click', () => {
    dialog.showModal();
    load();
  });
  reload.addEventListener('click', load);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving) return;
    saving = font.disabled = save.disabled = close.disabled = true;
    status.textContent = '設定を保存しています…';
    try {
      await api(defaultsPath, 'PUT', { font: font.value });
      status.textContent = '設定を保存しました。';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      saving = font.disabled = save.disabled = close.disabled = false;
    }
  });

  return async () => (await api(defaultsPath)).font;
}
