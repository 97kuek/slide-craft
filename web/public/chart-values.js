// The editable text is the source of truth for both browser and CLI edits.
export function percentage(text) {
  const raw = text.trim().normalize('NFKC').replace(/%$/, '').trim();
  if (raw === '' || raw === '—') return null;
  if (!/^\d+(\.\d+)?$/.test(raw) || Number(raw) > 100) return undefined;
  return Number(raw);
}

export function syncChart(chart) {
  const value = percentage(chart.querySelector('[data-sc-number]')?.textContent ?? '');
  const known = value != null;
  chart.style.setProperty('--sc-fill', (known ? value : 0) + '%');
  chart.toggleAttribute('data-sc-missing', !known);
  const meter = chart.querySelector('meter, [data-sc-band]');
  if (!meter) return;
  if (meter.matches('meter')) meter.value = known ? value : 0;
  meter.setAttribute('aria-label', chart.querySelector('[data-sc-label]')?.textContent.trim() || '割合');
  if (known) {
    meter.removeAttribute('aria-hidden');
    meter.setAttribute('aria-valuenow', String(value));
    meter.setAttribute('aria-valuetext', value + '%');
  } else {
    meter.setAttribute('aria-hidden', 'true');
    meter.removeAttribute('aria-valuenow');
    meter.setAttribute('aria-valuetext', '未入力');
  }
}
