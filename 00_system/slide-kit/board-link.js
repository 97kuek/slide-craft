// スライド HTML をブラウザで開いたときに、右上に「ボードで開く」を出す（画面だけ。印刷と PDF には出ない）。
// 押すと手元の保存用サーバ（127.0.0.1:47615）のボードに移る。
(() => {
  if (window.top !== window) return;   // ボードの中の縮小表示では出さない
  const PORT = '47615';
  let url;
  if (location.protocol === 'file:') url = `http://127.0.0.1:${PORT}/?f=` + encodeURIComponent(decodeURIComponent(location.pathname));
  else return;
  const add = () => {
    const st = document.createElement('style');
    st.textContent = '.sb-open{position:fixed;right:14px;top:12px;z-index:99;background:#4930BC;color:#fff;font:700 13px/1 "Noto Sans JP","Hiragino Sans",sans-serif;padding:9px 14px;border-radius:8px;text-decoration:none;box-shadow:0 2px 8px rgba(0,0,0,.2);opacity:.9}.sb-open:hover{opacity:1}@media print{.sb-open{display:none!important}}';
    const a = document.createElement('a');
    a.className = 'sb-open'; a.href = url; a.textContent = 'ボードで開く';
    document.head.appendChild(st); document.body.appendChild(a);
  };
  document.body ? add() : document.addEventListener('DOMContentLoaded', add);
})();
