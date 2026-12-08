/* Beams Hairline admin dashboard */
(function () {
  'use strict';
  const { h, api, toast, openDialog, closeDialog, money, date, imgUrl, STATUS_LABEL } = window.BH;
  const $ = (id) => document.getElementById(id);
  const STATUSES = Object.keys(STATUS_LABEL);
  const TABS = ['overview', 'orders', 'products', 'customers'];

  const state = { tab: 'overview', orders: [], products: [], customers: [], stats: null, lastPending: null, editing: null };

  /* ------------------------------------------------------------ sign in / out */
  async function boot() {
    try {
      const { user } = await api('/api/auth/me');
      if (user && user.role === 'admin') return enter(user);
    } catch { /* fall through to the sign-in form */ }
    $('gate').hidden = false;
  }

  $('gateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('gateError');
    err.hidden = true;
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const { user } = await api('/api/auth/login', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      if (user.role !== 'admin') {
        await api('/api/auth/logout', { method: 'POST' });
        throw new Error('This account does not have admin access. Customers can sign in on the store.');
      }
      e.target.reset();
      $('gate').hidden = true;
      enter(user);
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false;
    } finally { btn.disabled = false; }
  });

  $('logoutBtn').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    location.reload();
  });

  let pollTimer;
  function enter(user) {
    $('who').textContent = user.name;
    $('app').hidden = false;
    setTab(TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview');
    loadAll();
    pollTimer = setInterval(poll, 45000);
  }

  // A session that expired in the background sends us back to the sign-in form.
  function handleAuthError(e) {
    if (e.status === 401 || e.status === 403) { clearInterval(pollTimer); $('app').hidden = true; $('gate').hidden = false; toast('Your session ended. Please sign in again.', 'error'); return true; }
    return false;
  }

  /* ------------------------------------------------------------ tabs */
  function setTab(tab) {
    state.tab = tab;
    for (const t of TABS) $('tab-' + t).hidden = t !== tab;
    for (const b of document.querySelectorAll('.side-link')) {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    if (location.hash.slice(1) !== tab) history.replaceState(null, '', '#' + tab);
    window.scrollTo(0, 0);
  }
  for (const b of document.querySelectorAll('.side-link')) b.addEventListener('click', () => setTab(b.dataset.tab));

  /* ------------------------------------------------------------ data */
  async function loadAll() {
    try {
      const [s, o, p, c] = await Promise.all([
        api('/api/admin/stats'), api('/api/admin/orders'), api('/api/admin/products'), api('/api/admin/customers'),
      ]);
      state.stats = s; state.orders = o.orders; state.products = p.products; state.customers = c.customers;
      state.lastPending = s.pending;
      renderAll();
    } catch (e) { if (!handleAuthError(e)) toast(e.message, 'error'); }
  }

  async function poll() {
    try {
      const s = await api('/api/admin/stats');
      const grew = state.lastPending != null && s.pending > state.lastPending;
      state.lastPending = s.pending;
      state.stats = s;
      if (grew) {
        toast('New order received', 'success');
        const [o, c] = await Promise.all([api('/api/admin/orders'), api('/api/admin/customers')]);
        state.orders = o.orders; state.customers = c.customers;
        renderCustomers();
      }
      renderStats(); renderRecent(); renderOrders(); renderBadge();
    } catch (e) { handleAuthError(e); }
  }

  // Re-fetch the numbers that depend on order status (stats strip, badge, customer totals).
  async function refreshSummary() {
    const [s, c] = await Promise.all([api('/api/admin/stats'), api('/api/admin/customers')]);
    state.stats = s; state.lastPending = s.pending; state.customers = c.customers;
    renderStats(); renderBadge(); renderCustomers();
  }

  function renderAll() { renderStats(); renderRecent(); renderOrders(); renderProducts(); renderCustomers(); renderBadge(); }

  function renderBadge() {
    const n = state.stats ? state.stats.pending : 0;
    $('pendingBadge').textContent = n; $('pendingBadge').hidden = n === 0;
  }

  /* ------------------------------------------------------------ helpers */
  function table(columns, rows, empty) {
    if (!rows.length) return h('div', { class: 'empty' }, h('i', { class: 'fa-regular fa-folder-open' }), h('p', { text: empty }));
    return h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, columns.map((c) => h('th', { scope: 'col', text: c })))),
      h('tbody', {}, rows)));
  }
  const cell = (label, ...kids) => h('td', { 'data-label': label }, ...kids);
  const pill = (status) => h('span', { class: 'pill ' + status, text: STATUS_LABEL[status] });
  const itemCount = (o) => o.items.reduce((s, i) => s + i.qty, 0);

  /* ------------------------------------------------------------ overview */
  function renderStats() {
    const s = state.stats; if (!s) return;
    const card = (icon, label, value, note, tone) => h('div', { class: 'stat ' + (tone || '') },
      h('i', { class: 'fa-solid ' + icon }), h('span', { class: 'stat-label', text: label }), h('strong', { text: value }), note ? h('small', { text: note }) : null);
    $('statGrid').replaceChildren(
      card('fa-hourglass-half', 'Pending orders', String(s.pending), 'Waiting for you to confirm', s.pending ? 'alert' : ''),
      card('fa-calendar-week', 'Orders this week', String(s.ordersLast7Days), `${s.orders} in total`),
      card('fa-sack-dollar', 'Money received', money(s.revenue), 'Paid, shipped and delivered orders'),
      card('fa-clock', 'Awaiting payment', money(s.awaitingPayment), 'Pending and confirmed orders'),
      card('fa-users', 'Customers', String(s.customers)),
      card('fa-gem', 'Products', String(s.products)));
  }

  function renderRecent() {
    const rows = state.orders.slice(0, 5).map(orderRow);
    $('recentOrders').replaceChildren(table(['Order', 'Customer', 'Items', 'Total', 'Status', 'Placed', ''], rows, 'No orders yet. They will appear here as soon as customers check out.'));
  }

  /* ------------------------------------------------------------ orders */
  function orderRow(o) {
    return h('tr', {},
      cell('Order', h('strong', { text: o.ref })),
      cell('Customer', h('span', { class: 'cell-main', text: o.customer.name }), h('small', { text: o.customer.phone })),
      cell('Items', `${itemCount(o)}`),
      cell('Total', money(o.total)),
      cell('Status', pill(o.status)),
      cell('Placed', date(o.createdAt)),
      cell('', h('button', { type: 'button', class: 'btn ghost small', onclick: () => openOrder(o.id) }, 'View')));
  }

  function renderOrders() {
    const status = $('orderFilter').value;
    const q = $('orderSearch').value.trim().toLowerCase();
    const list = state.orders.filter((o) =>
      (status === 'all' || o.status === status) &&
      (!q || o.ref.toLowerCase().includes(q) || o.customer.name.toLowerCase().includes(q) || o.customer.phone.includes(q)));
    $('ordersTable').replaceChildren(table(['Order', 'Customer', 'Items', 'Total', 'Status', 'Placed', ''], list.map(orderRow),
      state.orders.length ? 'No orders match your search.' : 'No orders yet. They will appear here as soon as customers check out.'));
  }
  $('orderFilter').addEventListener('change', renderOrders);
  $('orderSearch').addEventListener('input', renderOrders);
  $('refreshOrders').addEventListener('click', async () => { await loadAll(); toast('Orders refreshed'); });

  function whatsappLink(o) {
    let n = o.customer.phone.replace(/\D/g, '');
    if (n.startsWith('0')) n = '234' + n.slice(1);
    const text = `Hello ${o.customer.name}, this is Beams Hairline about your order ${o.ref}.`;
    return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
  }

  function openOrder(id) {
    const o = state.orders.find((x) => x.id === id); if (!o) return;
    const select = h('select', { id: 'statusSelect', 'aria-label': 'Order status' }, STATUSES.map((s) => h('option', { value: s, selected: s === o.status }, STATUS_LABEL[s])));
    const saveBtn = h('button', { type: 'button', class: 'btn primary' }, 'Save status');
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        const { order } = await api('/api/admin/orders/' + o.id, { method: 'PATCH', body: { status: select.value } });
        Object.assign(o, order);
        toast(`${o.ref} marked as ${STATUS_LABEL[o.status].toLowerCase()}`, 'success');
        closeDialog($('orderModal'));
        await refreshSummary();
        renderRecent(); renderOrders();
      } catch (e) { if (!handleAuthError(e)) toast(e.message, 'error'); saveBtn.disabled = false; }
    });

    const info = (label, ...v) => h('div', { class: 'info' }, h('span', { text: label }), h('div', {}, ...v));
    $('orderModalBody').replaceChildren(
      h('button', { class: 'modal-x', type: 'button', 'data-close': true, 'aria-label': 'Close' }, h('i', { class: 'fa-solid fa-xmark' })),
      h('h2', { id: 'orderModalTitle' }, `Order ${o.ref} `, pill(o.status)),
      h('p', { class: 'muted', text: 'Placed ' + date(o.createdAt) }),
      h('div', { class: 'info-grid' },
        info('Customer', o.customer.name),
        info('Phone', h('a', { href: 'tel:' + o.customer.phone, text: o.customer.phone })),
        info('Email', h('a', { href: 'mailto:' + o.customer.email, text: o.customer.email })),
        info('Deliver to', o.customer.address, h('br'), o.customer.city)),
      o.note ? h('div', { class: 'note' }, h('strong', { text: 'Customer note' }), h('p', { text: o.note })) : null,
      h('ul', { class: 'order-items' },
        o.items.map((i) => h('li', {},
          h('img', { src: imgUrl(i.image), alt: '' }),
          h('div', {}, h('strong', { text: i.name }), h('small', { text: `${money(i.price)} × ${i.qty}` })),
          h('span', { text: money(i.price * i.qty) }))),
        h('li', { class: 'total' }, h('span', { text: 'Estimated total' }), h('strong', { text: money(o.total) }))),
      h('p', { class: 'hint', text: 'Prices are starting prices. Confirm the final amount with the customer before marking the order as paid.' }),
      h('div', { class: 'status-row' }, h('label', {}, 'Update status', select), saveBtn),
      h('a', { class: 'btn whatsapp', href: whatsappLink(o), target: '_blank', rel: 'noopener' }, h('i', { class: 'fa-brands fa-whatsapp' }), ' Message customer on WhatsApp'),
      h('details', { class: 'history' },
        h('summary', { text: 'Status history' }),
        h('ul', {}, o.history.map((x) => h('li', {}, pill(x.status), h('span', { text: date(x.at) }))))));
    openDialog($('orderModal'));
  }

  /* ------------------------------------------------------------ products */
  function renderProducts() {
    const rows = state.products.map((p) => h('tr', {},
      cell('Photo', h('img', { class: 'thumb', src: imgUrl(p.image), alt: '' })),
      cell('Product', h('span', { class: 'cell-main', text: p.name }), h('small', { class: 'clamp', text: p.description })),
      cell('Price', 'From ' + money(p.price)),
      cell('Section', p.section === 'arrivals' ? 'New arrivals' : 'Shop'),
      cell('Status', h('div', { class: 'chips' },
        h('span', { class: 'chip ' + (p.visible ? 'ok' : 'off'), text: p.visible ? 'Visible' : 'Hidden' }),
        h('span', { class: 'chip ' + (p.inStock ? 'ok' : 'warn'), text: p.inStock ? 'In stock' : 'Sold out' }))),
      cell('', h('div', { class: 'row-actions' },
        h('button', { type: 'button', class: 'btn ghost small', onclick: () => openProduct(p) }, 'Edit'),
        h('button', { type: 'button', class: 'btn danger small', onclick: () => removeProduct(p) }, 'Delete')))));
    $('productsTable').replaceChildren(table(['Photo', 'Product', 'Price', 'Section', 'Status', ''], rows, 'No products yet. Add your first one with the button above.'));
  }

  const pf = $('productForm');
  function setPreview(path) {
    const img = $('imgPreview');
    delete img.dataset.fallback;
    img.src = path ? imgUrl(path) : '';
    img.hidden = !path;
  }
  pf.elements.image.addEventListener('input', () => setPreview(pf.elements.image.value.trim()));

  function openProduct(p) {
    state.editing = p || null;
    $('productModalTitle').textContent = p ? 'Edit product' : 'Add product';
    $('productError').hidden = true;
    pf.reset();
    const v = p || { name: '', description: '', price: '', section: 'shop', tag: '', tagStyle: 'red', image: '', visible: true, inStock: true, featured: false };
    for (const k of ['name', 'description', 'price', 'section', 'tag', 'tagStyle', 'image']) pf.elements[k].value = v[k];
    for (const k of ['visible', 'inStock', 'featured']) pf.elements[k].checked = Boolean(v[k]);
    setPreview(v.image);
    openDialog($('productModal'));
  }
  $('addProduct').addEventListener('click', () => openProduct(null));

  // Resize large phone photos in the browser before uploading (faster pages, no size errors).
  function prepareImage(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return reject(new Error('Choose a PNG, JPG, WEBP or GIF photo.'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read that file.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('That file could not be opened as an image.'));
        img.onload = () => {
          const max = 1400;
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
          const data = c.toDataURL('image/jpeg', 0.78);
          if (data.length > 3.7 * 1024 * 1024) return reject(new Error('This photo is too large to upload. Choose a smaller photo.'));
          resolve(data);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  $('imgFile').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    const btn = e.target.closest('label');
    btn.classList.add('busy');
    try {
      const data = await prepareImage(file);
      const { path } = await api('/api/admin/upload', { method: 'POST', body: { data } });
      pf.elements.image.value = path;
      setPreview(path);
      toast('Photo uploaded', 'success');
    } catch (ex) { toast(ex.message, 'error'); }
    finally { btn.classList.remove('busy'); e.target.value = ''; }
  });

  pf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('productError'); err.hidden = true;
    const f = pf.elements;
    const body = {
      name: f.name.value, description: f.description.value, price: f.price.value, section: f.section.value,
      tag: f.tag.value, tagStyle: f.tagStyle.value, image: f.image.value.trim(),
      visible: f.visible.checked, inStock: f.inStock.checked, featured: f.featured.checked,
    };
    const btn = $('productSave'); btn.disabled = true;
    try {
      const editing = state.editing;
      const { product } = await api(editing ? '/api/admin/products/' + editing.id : '/api/admin/products', { method: editing ? 'PUT' : 'POST', body });
      if (editing) state.products[state.products.findIndex((p) => p.id === editing.id)] = product; else state.products.push(product);
      renderProducts();
      closeDialog($('productModal'));
      toast(editing ? 'Product updated' : 'Product added', 'success');
      const s = await api('/api/admin/stats'); state.stats = s; renderStats();
    } catch (ex) {
      if (!handleAuthError(ex)) { err.textContent = ex.message; err.hidden = false; }
    } finally { btn.disabled = false; }
  });

  async function removeProduct(p) {
    if (!confirm(`Delete "${p.name}"? Customers will no longer see it. Past orders keep their details.\n\nTip: untick "Show on website" instead if you only want to hide it for now.`)) return;
    try {
      await api('/api/admin/products/' + p.id, { method: 'DELETE' });
      state.products = state.products.filter((x) => x.id !== p.id);
      renderProducts();
      toast('Product deleted');
      const s = await api('/api/admin/stats'); state.stats = s; renderStats();
    } catch (e) { if (!handleAuthError(e)) toast(e.message, 'error'); }
  }

  /* ------------------------------------------------------------ customers */
  function renderCustomers() {
    const rows = state.customers.map((c) => h('tr', {},
      cell('Customer', h('span', { class: 'cell-main', text: c.name })),
      cell('Email', h('a', { href: 'mailto:' + c.email, text: c.email })),
      cell('Phone', c.phone ? h('a', { href: 'tel:' + c.phone, text: c.phone }) : '–'),
      cell('Orders', String(c.orders)),
      cell('Total paid', money(c.spent)),
      cell('Joined', date(c.joined))));
    $('customersTable').replaceChildren(table(['Customer', 'Email', 'Phone', 'Orders', 'Total paid', 'Joined'], rows, 'No customers yet. Accounts appear here when people sign up on the store.'));
  }

  boot();
})();
