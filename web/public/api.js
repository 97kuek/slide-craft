// JSON requests to the local server. Errors carry the server's message and the HTTP status.
export async function api(path, method = 'GET', body, { keepalive = false } = {}) {
  const options = { method, keepalive };
  if (body !== undefined) {
    options.headers = { 'content-type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || '通信に失敗しました。');
    error.status = response.status;
    throw error;
  }
  return data;
}
