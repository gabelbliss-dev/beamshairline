/* Beams Hairline storefront: products, cart, checkout, login and "My orders" */
(function () {
  'use strict';
  const { h, api, toast, openDialog, closeDialog, money, date, imgUrl, STATUS_LABEL } = window.BH;
  const $ = (id) => document.getElementById(id);

  // Customers get a message link here after ordering. Same WhatsApp link already used on the site.
  const WHATSAPP_LINK = 'https://wa.me/message/6GNNWH7KD3O7D1';

  const state = { user: null, products: [], cart: loadCart(), view: 'cart', afterLogin: null, lastOrder: null };

  /* ---------------------------------------------------------------- cart storage */
  function loadCart() {
    try {
      const raw = JSON.parse(localStorage.getItem('bh_cart') || '[]');
      return Array.isArray(raw) ? raw.filter((i) => i && typeof i.id === 'string' && i.qty > 0).map((i) => ({ id: i.id, qty: Math.min(20, Math.floor(i.qty)) })) : [];
    } catch { return []; }
  }
  function saveCart() {
    try { localStorage.setItem('bh_cart', JSON.stringify(state.cart)); } catch { /* storage blocked: cart lasts for this visit only */ }
    renderCartCount();
  }
  const productById = (id) => state.products.find((p) => p.id === id);
  const cartLines = () => state.cart.map((i) => ({ ...i, product: productById(i.id) })).filter((l) => l.product);
  const cartTotal = () => cartLines().reduce((s, l) => s + l.product.price * l.qty, 0);

  function addToCart(id) {
    const line = state.cart.find((i) => i.id === id);
    if (line) line.qty = Math.min(20, line.qty + 1); else state.cart.push({ id, qty: 1 });
    saveCart();
    const p = productById(id);
    toast(`${p ? p.name : 'Item'} added to your cart`, 'success');
    const badge = $('cartCount');
    badge.classList.remove('bump'); void badge.offsetWidth; badge.classList.add('bump');
  }
  function setQty(id, qty) {
    if (qty < 1) state.cart = state.cart.filter((i) => i.id !== id);
    else { const l = state.cart.find((i) => i.id === id); if (l) l.qty = Math.min(20, qty); }
    saveCart();
    renderCart();
  }

  function renderCartCount() {
    const n = cartLines().reduce((s, l) => s + l.qty, 0);
    const badge = $('cartCount');
    badge.textContent = n;
    badge.hidden = n === 0;
    $('cartBtn').setAttribute('aria-label', n ? `Open cart, ${n} item${n === 1 ? '' : 's'}` : 'Open cart');
  }

  /* ---------------------------------------------------------------- products */
  function productCard(p) {
    const tags = [];
    if (!p.inStock) tags.push(h('span', { class: 'card-tag sold', text: 'Sold out' }));
    else if (p.tag) tags.push(h('span', { class: 'card-tag' + (p.tagStyle === 'gold' ? ' gold' : ''), text: p.tag }));
    return h('article', { class: 'product-card' + (p.featured ? ' featured' : '') },
      h('div', { class: 'card-img-holder' },
        h('img', { src: imgUrl(p.image), alt: p.name, loading: 'lazy' }), ...tags),
      h('div', { class: 'card-content' },
        h('h2', { text: p.name }),
        h('p', { text: p.description }),
        h('div', { class: 'card-footer' },
          h('span', { class: 'price', text: 'From ' + money(p.price) }),
          h('button', {
            type: 'button', class: 'BTN card-btn', disabled: !p.inStock,
            'aria-label': p.inStock ? `Add ${p.name} to cart` : `${p.name} is sold out`,
            onclick: () => addToCart(p.id),
          }, p.inStock ? [h('i', { class: 'fa-solid fa-bag-shopping' }), ' Add to cart'] : 'Sold out'))));
  }

  function renderProducts() {
    const fill = (el, list, empty) => {
      el.replaceChildren(...(list.length ? list.map(productCard) : [h('p', { class: 'grid-status', text: empty })]));
    };
    const arrivalsGrid = $('arrivalsGrid');
    if (arrivalsGrid) fill(arrivalsGrid, state.products.filter((p) => p.section === 'arrivals'), 'New drops are on the way. Check back soon.');
    if ($('shopGrid')) renderShopProducts();
    // forget cart lines for products that no longer exist
    const before = state.cart.length;
    state.cart = state.cart.filter((i) => productById(i.id));
    if (state.cart.length !== before) saveCart(); else renderCartCount();
  }

  function renderShopProducts() {
    const shopProducts = document.body.classList.contains('shop-page-view')
      ? state.products
      : state.products.filter((p) => p.section !== 'arrivals');
    const category = $('shopCategory');
    const selectedStyle = category.value;
    const styles = [...new Set(shopProducts.map((p) => p.name).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    category.replaceChildren(h('option', { value: 'all' }, 'All styles'), ...styles.map((style) => h('option', { value: style, text: style })));
    category.value = styles.includes(selectedStyle) ? selectedStyle : 'all';

    const query = $('shopSearch').value.trim().toLocaleLowerCase();
    let matches = shopProducts.filter((p) => {
      const matchesStyle = category.value === 'all' || p.name === category.value;
      const searchable = `${p.name} ${p.description} ${p.tag || ''}`.toLocaleLowerCase();
      return matchesStyle && (!query || searchable.includes(query));
    });
    const sort = $('shopSort').value;
    if (sort === 'price-low') matches.sort((a, b) => a.price - b.price);
    else if (sort === 'price-high') matches.sort((a, b) => b.price - a.price);
    else if (sort === 'name') matches.sort((a, b) => a.name.localeCompare(b.name));
    else matches.sort((a, b) => Number(b.featured) - Number(a.featured));

    $('shopResultCount').textContent = shopProducts.length
      ? `Showing ${matches.length} of ${shopProducts.length} ${shopProducts.length === 1 ? 'piece' : 'pieces'}`
      : '';
    $('clearShopSearch').hidden = !query;
    const emptyMessage = shopProducts.length
      ? 'No pieces match your search and filters. Try another style or search.'
      : 'Our collection is being updated. Message us on WhatsApp to order.';
    $('shopGrid').replaceChildren(...(matches.length
      ? matches.map(productCard)
      : [h('p', { class: 'grid-status shop-empty', text: emptyMessage })]));
  }

  if ($('shopSearch')) {
    $('shopSearch').addEventListener('input', renderShopProducts);
    $('shopCategory').addEventListener('change', renderShopProducts);
    $('shopSort').addEventListener('change', renderShopProducts);
    $('clearShopSearch').addEventListener('click', () => {
      $('shopSearch').value = '';
      $('shopSearch').focus();
      renderShopProducts();
    });
  }

  async function loadProducts() {
    try {
      state.products = (await api('/api/products')).products;
      renderProducts();
    } catch (e) {
      const retry = h('button', { type: 'button', class: 'BTN btn-solid', onclick: loadProducts }, 'Try again');
      for (const id of ['arrivalsGrid', 'shopGrid']) {
        const grid = $(id);
        if (!grid) continue;
        grid.replaceChildren(h('div', { class: 'grid-status' }, h('p', { text: e.message }), retry.cloneNode(true)));
        grid.querySelector('button').addEventListener('click', loadProducts);
      }
    }
  }

  /* ---------------------------------------------------------------- account */
  function setUser(user) {
    state.user = user;
    $('accountLabel').textContent = user ? user.name.split(' ')[0] : 'Log in';
    $('accountBtn').setAttribute('aria-label', user ? `Account menu for ${user.name}` : 'Log in or create an account');
    $('accountName').textContent = user ? user.name : '';
    $('adminLink').hidden = !(user && user.role === 'admin');
    closeAccountMenu();
  }
  function closeAccountMenu() { $('accountMenu').hidden = true; $('accountBtn').setAttribute('aria-expanded', 'false'); }

  $('accountBtn').addEventListener('click', () => {
    if (!state.user) return openAuth();
    const menu = $('accountMenu');
    menu.hidden = !menu.hidden;
    $('accountBtn').setAttribute('aria-expanded', String(!menu.hidden));
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.account-wrap')) closeAccountMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAccountMenu(); });

  $('logoutBtn').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    setUser(null);
    toast('You have been logged out');
  });
  $('myOrdersBtn').addEventListener('click', () => { closeAccountMenu(); openOrders(); });

  /* ---------------------------------------------------------------- auth modal */
  function showTab(which) {
    const login = which === 'login';
    $('loginForm').hidden = !login;
    $('registerForm').hidden = login;
    $('tabLogin').classList.toggle('active', login);
    $('tabRegister').classList.toggle('active', !login);
    $('tabLogin').setAttribute('aria-selected', String(login));
    $('tabRegister').setAttribute('aria-selected', String(!login));
    $('authTitle').textContent = login ? 'Welcome back' : 'Create your account';
    for (const id of ['loginError', 'registerError']) $(id).hidden = true;
    const first = (login ? $('loginForm') : $('registerForm')).querySelector('input');
    if (first) first.focus();
  }
  $('tabLogin').addEventListener('click', () => showTab('login'));
  $('tabRegister').addEventListener('click', () => showTab('register'));

  function openAuth(message, afterLogin) {
    state.afterLogin = afterLogin || null;
    $('authSub').textContent = message || 'Log in to place orders and track them.';
    showTab('login');
    openDialog($('authModal'));
  }

  async function submitAuth(form, url, errorEl) {
    const btn = form.querySelector('button[type=submit]');
    const data = Object.fromEntries(new FormData(form));
    errorEl.hidden = true;
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = 'Please wait…';
    try {
      const { user } = await api(url, { method: 'POST', body: data });
      form.reset();
      setUser(user);
      closeDialog($('authModal'));
      toast(`Welcome, ${user.name.split(' ')[0]}!`, 'success');
      const next = state.afterLogin; state.afterLogin = null;
      if (next) next();
    } catch (e) {
      errorEl.textContent = e.message;
      errorEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }
  $('loginForm').addEventListener('submit', (e) => { e.preventDefault(); submitAuth(e.target, '/api/auth/login', $('loginError')); });
  $('registerForm').addEventListener('submit', (e) => { e.preventDefault(); submitAuth(e.target, '/api/auth/register', $('registerError')); });

  /* ---------------------------------------------------------------- cart drawer */
  $('cartBtn').addEventListener('click', () => { state.view = 'cart'; renderCart(); openDialog($('cartDrawer')); });

  function renderCart() {
    const body = $('cartBody');
    const foot = $('cartFoot');
    if (state.view === 'checkout') { foot.hidden = true; return renderCheckout(body); }
    if (state.view === 'done') { foot.hidden = true; return renderDone(body); }

    const lines = cartLines();
    $('cartTitle').textContent = 'Your cart';
    if (!lines.length) {
      foot.hidden = true;
      body.replaceChildren(h('div', { class: 'empty-state' },
        h('i', { class: 'fa-solid fa-bag-shopping' }),
        h('h3', { text: 'Your cart is empty' }),
        h('p', { text: 'Pick a wig or bundle you love and it will wait for you here.' }),
        h('button', { type: 'button', class: 'BTN btn-solid', onclick: () => { closeDialog($('cartDrawer')); location.hash = '#shop'; } }, 'Browse the collection')));
      return;
    }
    foot.hidden = false;
    $('cartTotal').textContent = money(cartTotal());
    body.replaceChildren(...lines.map((l) => h('div', { class: 'cart-line' },
      h('img', { src: imgUrl(l.product.image), alt: '' }),
      h('div', { class: 'cart-line-info' },
        h('strong', { text: l.product.name }),
        h('span', { class: 'cart-line-desc', text: l.product.description }),
        h('span', { class: 'cart-line-price', text: money(l.product.price) + ' each' }),
        h('div', { class: 'cart-line-controls' },
          h('div', { class: 'qty' },
            h('button', { type: 'button', 'aria-label': `Decrease quantity of ${l.product.name}`, onclick: () => setQty(l.id, l.qty - 1) }, '−'),
            h('span', { 'aria-live': 'polite', text: String(l.qty) }),
            h('button', { type: 'button', 'aria-label': `Increase quantity of ${l.product.name}`, onclick: () => setQty(l.id, l.qty + 1) }, '+')),
          h('button', { type: 'button', class: 'link-btn', onclick: () => setQty(l.id, 0) }, 'Remove'))),
      h('strong', { class: 'cart-line-total', text: money(l.product.price * l.qty) }))));
  }

  $('checkoutBtn').addEventListener('click', () => {
    const go = () => { state.view = 'checkout'; renderCart(); openDialog($('cartDrawer')); };
    if (!state.user) {
      closeDialog($('cartDrawer'));
      setTimeout(() => openAuth('Log in or create an account to place your order.', go), 220);
      return;
    }
    go();
  });

  function field(label, input) { return h('label', {}, label, input); }

  function renderCheckout(body) {
    $('cartTitle').textContent = 'Delivery details';
    const u = state.user || {};
    const err = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const submit = h('button', { type: 'submit', class: 'BTN btn-solid block' }, 'Place order');
    const form = h('form', { class: 'form', novalidate: true },
      field('Recipient name', h('input', { name: 'name', type: 'text', autocomplete: 'name', required: true, value: u.name || '', 'data-autofocus': true })),
      field('Phone number', h('input', { name: 'phone', type: 'tel', inputmode: 'tel', autocomplete: 'tel', required: true, value: u.phone || '', placeholder: '08012345678' })),
      field('Delivery address', h('textarea', { name: 'address', rows: '2', autocomplete: 'street-address', required: true, placeholder: 'House number, street, area' })),
      field('City and state', h('input', { name: 'city', type: 'text', autocomplete: 'address-level2', required: true, placeholder: 'e.g. Ikeja, Lagos' })),
      field('Order notes (optional)', h('textarea', { name: 'note', rows: '3', placeholder: 'Preferred length, colour, cap size, delivery timing…' })),
      h('div', { class: 'checkout-summary' },
        h('span', { text: `${cartLines().reduce((s, l) => s + l.qty, 0)} item(s)` }),
        h('strong', { text: 'Estimated total ' + money(cartTotal()) })),
      err, submit,
      h('button', { type: 'button', class: 'link-btn center', onclick: () => { state.view = 'cart'; renderCart(); } }, 'Back to cart'));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      submit.disabled = true; submit.textContent = 'Placing order…';
      const f = Object.fromEntries(new FormData(form));
      try {
        const { order } = await api('/api/orders', {
          method: 'POST',
          body: { ...f, items: state.cart.map((i) => ({ productId: i.id, qty: i.qty })) },
        });
        state.cart = []; saveCart();
        state.lastOrder = order;
        state.view = 'done';
        renderCart();
      } catch (ex) {
        if (ex.status === 401) {
          setUser(null);
          closeDialog($('cartDrawer'));
          setTimeout(() => openAuth('Your session ended. Please log in again to finish your order.', () => { state.view = 'checkout'; renderCart(); openDialog($('cartDrawer')); }), 220);
          return;
        }
        err.textContent = ex.message; err.hidden = false;
        submit.disabled = false; submit.textContent = 'Place order';
      }
    });
    body.replaceChildren(form);
    const first = form.querySelector('input'); if (first) first.focus();
  }

  function renderDone(body) {
    const o = state.lastOrder;
    $('cartTitle').textContent = 'Order placed';
    body.replaceChildren(h('div', { class: 'done-state' },
      h('div', { class: 'done-icon' }, h('i', { class: 'fa-solid fa-check' })),
      h('h3', { text: 'Thank you, your order is in' }),
      h('p', { class: 'order-ref', text: o.ref }),
      h('p', { text: `We will contact you on ${o.customer.phone} to confirm your final price, delivery and payment. Quote ${o.ref} when you message us.` }),
      h('a', { class: 'BTN btn-solid block', href: WHATSAPP_LINK, target: '_blank', rel: 'noopener' }, h('i', { class: 'fa-brands fa-whatsapp' }), ' Message us on WhatsApp'),
      h('button', { type: 'button', class: 'BTN btn-ghost block', onclick: () => { closeDialog($('cartDrawer')); openOrders(); } }, 'View my orders'),
      h('button', { type: 'button', class: 'link-btn center', onclick: () => closeDialog($('cartDrawer')) }, 'Continue shopping')));
  }

  /* ---------------------------------------------------------------- my orders */
  async function openOrders() {
    if (!state.user) return openAuth('Log in to see your orders.', openOrders);
    const list = $('ordersList');
    list.replaceChildren(h('div', { class: 'grid-status' }, h('span', { class: 'spinner' }), ' Loading your orders…'));
    openDialog($('ordersModal'));
    try {
      const { orders } = await api('/api/orders/mine');
      renderOrders(orders);
    } catch (e) {
      list.replaceChildren(h('p', { class: 'form-error', text: e.message }));
    }
  }

  function renderOrders(orders) {
    const list = $('ordersList');
    if (!orders.length) {
      list.replaceChildren(h('div', { class: 'empty-state' },
        h('i', { class: 'fa-solid fa-box-open' }),
        h('h3', { text: 'No orders yet' }),
        h('p', { text: 'When you place an order it will show up here so you can follow its progress.' }),
        h('button', { type: 'button', class: 'BTN btn-solid', onclick: () => { closeDialog($('ordersModal')); location.hash = '#shop'; } }, 'Start shopping')));
      return;
    }
    list.replaceChildren(...orders.map((o) => h('article', { class: 'order-card' },
      h('header', {},
        h('div', {}, h('strong', { text: o.ref }), h('span', { class: 'muted', text: date(o.createdAt) })),
        h('span', { class: 'pill ' + o.status, text: STATUS_LABEL[o.status] })),
      h('ul', { class: 'order-items' }, o.items.map((i) => h('li', {},
        h('span', { text: `${i.name} × ${i.qty}` }),
        h('span', { text: money(i.price * i.qty) })))),
      h('footer', {},
        h('strong', { text: 'Total ' + money(o.total) }),
        o.status === 'pending' ? h('button', {
          type: 'button', class: 'link-btn danger',
          onclick: async (ev) => {
            if (!confirm(`Cancel order ${o.ref}?`)) return;
            ev.target.disabled = true;
            try { await api(`/api/orders/${o.id}/cancel`, { method: 'POST' }); toast('Order cancelled'); openOrders(); }
            catch (ex) { toast(ex.message, 'error'); ev.target.disabled = false; }
          },
        }, 'Cancel order') : null))));
  }

  /* ---------------------------------------------------------------- mobile menu + scroll spy */
  const menu = $('mainMenu');
  const toggle = $('menuToggle');
  function setMenu(open) {
    menu.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    toggle.firstElementChild.className = open ? 'fa-solid fa-xmark' : 'fa-solid fa-bars';
  }
  toggle.addEventListener('click', () => setMenu(!menu.classList.contains('open')));
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.navbar')) setMenu(false); });
  window.matchMedia('(min-width: 901px)').addEventListener('change', () => setMenu(false));

  if ('IntersectionObserver' in window) {
    const links = [...menu.querySelectorAll('.nav-link:not(.nav-book-mobile)')];
    const pagePath = (path) => path === '/' ? '/index.html' : path.replace(/\/$/, '');
    const linksToSection = (link, sectionId) => {
      const href = new URL(link.href, location.href);
      if (sectionId === 'shop' && href.pathname.endsWith('/shop.html')) return true;
      return pagePath(href.pathname) === pagePath(location.pathname) && href.hash === '#' + sectionId;
    };
    const sections = ['arrivals', 'shop', 'choose-us', 'contact'].map((id) => document.getElementById(id));
    const spy = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        for (const a of links) a.classList.toggle('active', linksToSection(a, en.target.id));
      }
    }, { rootMargin: '-45% 0px -50% 0px' });
    sections.forEach((s) => s && spy.observe(s));
    const hero = document.querySelector('.hero-section');
    if (hero) new IntersectionObserver(([en]) => {
      if (!en.isIntersecting) return;
      for (const a of links) {
        const href = new URL(a.href, location.href);
        a.classList.toggle('active', pagePath(href.pathname) === pagePath(location.pathname) && !href.hash);
      }
    }, { threshold: 0.4 }).observe(hero);
  }

  /* ---------------------------------------------------------------- start */
  renderCartCount();
  loadProducts();
  api('/api/auth/me').then(({ user }) => setUser(user)).catch(() => setUser(null));
})();
