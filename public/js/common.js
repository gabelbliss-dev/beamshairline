/* Shared helpers for the store (app.js) and the admin dashboard (admin.js) */
(function () {
  'use strict';

  const money = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 });
  const dateFmt = new Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

  /* Build DOM safely: text is always inserted as text, never as HTML. */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  async function api(url, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'same-origin',
      });
    } catch {
      throw new Error('Cannot reach the server. Check your internet connection and try again.');
    }
    let data = {};
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) {
      const err = new Error(data.error || 'Something went wrong. Please try again.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  /* Image URLs: paths are stored like "images/10 bone.jpg", so encode spaces. */
  const imgUrl = (p) => /^https:\/\//i.test(String(p)) ? String(p) : '/' + String(p).split('/').map(encodeURIComponent).join('/');

  const PLACEHOLDER = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#f3e7e7"/>' +
    '<g fill="none" stroke="#af4343" stroke-width="6" stroke-linecap="round" opacity=".55"><path d="M120 280c0-90 40-150 80-150s80 60 80 150"/><path d="M160 280c0-60 18-100 40-100s40 40 40 100"/></g></svg>');

  // Any image that fails to load (missing file, bad path) shows a neutral placeholder instead of a broken icon.
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && t.src !== PLACEHOLDER && !t.dataset.fallback) {
      t.dataset.fallback = '1';
      t.src = PLACEHOLDER;
    }
  }, true);

  /* Toasts */
  function toast(message, type = 'info') {
    let box = document.getElementById('toasts');
    if (!box) {
      box = h('div', { id: 'toasts', class: 'toasts', 'aria-live': 'polite', role: 'status' });
      document.body.append(box);
    }
    box.replaceChildren(); // one message at a time, so toasts never pile up over buttons
    const t = h('div', { class: 'toast ' + type, text: message });
    box.append(t);
    setTimeout(() => t.classList.add('out'), 3800);
    setTimeout(() => t.remove(), 4300);
  }

  /* Modal / drawer helper: Esc to close, click backdrop to close, focus handling, scroll lock. */
  const openStack = [];
  function openDialog(el) {
    el.hidden = false;
    el._returnFocus = document.activeElement;
    requestAnimationFrame(() => el.classList.add('open'));
    openStack.push(el);
    document.body.classList.add('no-scroll');
    const first = el.querySelector('[data-autofocus]') || el.querySelector('input, select, textarea, button');
    if (first) setTimeout(() => first.focus(), 60);
  }
  function closeDialog(el) {
    if (el.hidden) return;
    el.classList.remove('open');
    const i = openStack.indexOf(el);
    if (i >= 0) openStack.splice(i, 1);
    setTimeout(() => { el.hidden = true; }, 200);
    if (!openStack.length) document.body.classList.remove('no-scroll');
    if (el._returnFocus && el._returnFocus.focus) el._returnFocus.focus();
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openStack.length) closeDialog(openStack[openStack.length - 1]);
    // keep Tab focus inside the open dialog
    if (e.key === 'Tab' && openStack.length) {
      const el = openStack[openStack.length - 1];
      const f = [...el.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea')].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-close]');
    if (closer) { const d = closer.closest('.modal, .drawer'); if (d) closeDialog(d); }
    if (e.target.classList && (e.target.classList.contains('modal') || e.target.classList.contains('drawer'))) closeDialog(e.target);
  });

  const STATUS_LABEL = { pending: 'Pending', confirmed: 'Confirmed', paid: 'Paid', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled' };

  window.BH = {
    h, api, toast, openDialog, closeDialog, imgUrl, STATUS_LABEL,
    money: (n) => money.format(n),
    date: (iso) => dateFmt.format(new Date(iso)),
  };
})();
