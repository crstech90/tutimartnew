// Small helpers shared by the admin and seller panels.
const $ = (s, el = document) => el.querySelector(s);

// html`` escapes every value, so names typed by users cannot inject script.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const html = (strings, ...values) => new Safe(strings.reduce((out, s, i) => {
  const v = values[i - 1];
  return out + (Array.isArray(v) ? v.map((x) => (x instanceof Safe ? x : esc(x))).join('') : v instanceof Safe ? v : esc(v)) + s;
}));

const rs = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const date = (d) => new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const badge = (s) => html`<span class="badge ${s}">${s}</span>`;
const table = (heads, rows) => (rows.length
  ? html`<div class="card scroll"><table><tr>${heads.map((h) => html`<th>${h}</th>`)}</tr>${rows}</table></div>`
  : html`<div class="card muted">Nothing here yet.</div>`);

function toast(message) {
  const t = $('#toast');
  t.textContent = message;
  t.style.display = 'block';
  clearTimeout(t.timer);
  t.timer = setTimeout(() => { t.style.display = 'none'; }, 3500);
}

function startPanel({ role, title, tabs, extraLogin }) {
  const key = `tutimart_${role}`;
  let token = localStorage.getItem(key);
  let current = Object.keys(tabs)[0];
  const actions = {};

  async function api(method, path, body) {
    const isForm = body instanceof FormData;
    const r = await fetch(`/api${path}`, {
      method,
      headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && !isForm && { 'Content-Type': 'application/json' }) },
      body: isForm ? body : body && JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && token) { logout(); }
    if (!r.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function logout() { token = null; localStorage.removeItem(key); showLogin(); }
  function signedIn(t) { token = t; localStorage.setItem(key, t); show(current); }

  const guard = async (fn) => { try { await fn(); } catch (e) { toast(e.message); } };

  function showLogin() {
    $('#app').innerHTML = html`<div class="login"><form class="card" id="login"><h2>${title}</h2>
      <label>Mobile number<input name="phone" inputmode="numeric" required></label>
      <label>Password<input name="password" type="password" required></label>
      <button>Log in</button></form>${extraLogin ? extraLogin.view : ''}</div>`;
    $('#login').onsubmit = (e) => {
      e.preventDefault();
      guard(async () => {
        const r = await api('POST', '/auth/login', Object.fromEntries(new FormData(e.target)));
        if (r.user.role !== role) throw new Error(`This is not a ${role} account`);
        signedIn(r.token);
      });
    };
    if (extraLogin) extraLogin.bind({ api, guard, signedIn });
  }

  async function show(name) {
    if (!token) return showLogin();
    current = name;
    $('#app').innerHTML = html`<header><b>${title}</b><button class="alt" data-act="logout">Log out</button></header>
      <nav>${Object.keys(tabs).map((t) => html`<button class="${t === name ? 'on' : ''}" data-tab="${t}">${t}</button>`)}</nav>
      <main id="main">Loading…</main>`;
    try {
      const main = $('#main');
      await tabs[name]({ api, main, actions, reload: () => show(current), guard, signedIn });
    } catch (e) {
      if ($('#main')) $('#main').innerHTML = html`<div class="card">${e.message}</div>`;
    }
  }

  document.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) return show(tab.dataset.tab);
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'logout') return logout();
    btn.disabled = true;
    guard(() => actions[btn.dataset.act](btn.dataset)).finally(() => { btn.disabled = false; });
  });

  show(current);
}

// Change-password card used by both panels.
function passwordCard(el, { api, guard, signedIn }) {
  el.insertAdjacentHTML('beforeend', html`<form class="card" id="pw"><h3>Change password</h3>
    <label>Current password<input name="current" type="password" required></label>
    <label>New password (8+ characters)<input name="next" type="password" minlength="8" required></label>
    <button>Change password</button></form>`.toString());
  $('#pw').onsubmit = (e) => {
    e.preventDefault();
    guard(async () => {
      const r = await api('POST', '/auth/password', Object.fromEntries(new FormData(e.target)));
      toast('Password changed');
      signedIn(r.token);
    });
  };
}

const NEXT = { PLACED: 'CONFIRMED', CONFIRMED: 'PACKED', PACKED: 'SHIPPED', SHIPPED: 'DELIVERED' };
const orderRow = (o, buttons) => html`<tr>
  <td><b>#${o.id}</b><div class="muted">${date(o.created_at)}</div></td>
  <td>${o.items.map((i) => html`<div>${i.qty} × ${i.product_name} (${[i.size, i.color].filter(Boolean).join(', ')})</div>`)}<div class="muted">${o.shop_name}</div></td>
  <td>${o.ship_name}<div class="muted">${o.ship_phone}<br>${o.ship_address} - ${o.ship_pincode}</div></td>
  <td>${rs(o.items_total)}<div class="muted">${o.payment_method === 'COD' ? 'Cash on Delivery' : 'Google Pay'}</div>${badge(o.payment_status)}</td>
  <td>${badge(o.status)}</td><td>${buttons}</td></tr>`;
