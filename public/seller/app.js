const variantRow = (v = {}) => html`<div class="grid variant" style="grid-template-columns:1fr 1fr 1fr">
  <label>Size<input class="v-size" value="${v.size || ''}" placeholder="M / 38 / Free"></label>
  <label>Colour<input class="v-color" value="${v.color || ''}"></label>
  <label>Stock<input class="v-stock" type="number" min="0" value="${v.stock ?? ''}"></label></div>`;

async function productForm(ctx, product) {
  const { api, main, guard, reload } = ctx;
  const cats = await api('GET', '/categories');
  const p = product || { variants: [{}] };
  main.innerHTML = html`<form class="card" id="prod"><h3>${product ? 'Edit product' : 'Add product'}</h3>
    <label>Product name<input name="name" value="${p.name || ''}" required></label>
    <label>Category<select name="category_id">${cats.map((c) => html`<option value="${c.id}" ${new Safe(c.id === p.category_id ? 'selected' : '')}>${c.name}</option>`)}</select></label>
    <label>Description<textarea name="description" rows="3">${p.description || ''}</textarea></label>
    <div class="grid"><label>Selling price (₹)<input name="price" type="number" step="0.01" value="${p.price || ''}" required></label>
    <label>MRP (₹, optional)<input name="mrp" type="number" step="0.01" value="${p.mrp || ''}"></label></div>
    <div id="variants">${p.variants.map(variantRow)}</div>
    <button type="button" class="alt" id="more">+ Add size</button>
    <label style="margin-top:12px">Photo (JPG/PNG/WEBP, up to 4 MB)<input name="image" type="file" accept="image/jpeg,image/png,image/webp"></label>
    <button id="save">Save product</button> <button type="button" class="alt" id="back">Back</button></form>`;
  $('#more').onclick = () => $('#variants').insertAdjacentHTML('beforeend', variantRow().toString());
  $('#back').onclick = reload;
  let id = product?.id;
  $('#prod').onsubmit = (e) => {
    e.preventDefault();
    $('#save').disabled = true;
    guard(async () => {
      const data = Object.fromEntries(new FormData(e.target));
      const { image } = data;
      delete data.image;
      data.variants = [...document.querySelectorAll('.variant')]
        .map((r) => ({ size: $('.v-size', r).value.trim(), color: $('.v-color', r).value.trim(), stock: $('.v-stock', r).value }))
        .filter((v) => v.size);
      if (id) await api('PUT', `/seller/products/${id}`, data);
      else id = (await api('POST', '/seller/products', data)).id; // remembered, so a retry does not duplicate
      if (image && image.size) {
        const form = new FormData();
        form.append('image', image);
        await api('POST', `/seller/products/${id}/image`, form);
      }
      toast('Product saved');
      reload();
    }).finally(() => { if ($('#save')) $('#save').disabled = false; });
  };
}

startPanel({
  role: 'seller',
  title: 'TutiMart Seller',
  extraLogin: {
    view: html`<form class="card" id="reg"><h3>New seller registration</h3>
      <label>Your name<input name="name" required></label>
      <label>Mobile number<input name="phone" required></label>
      <label>Password (8+ characters)<input name="password" type="password" minlength="8" required></label>
      <label>Shop name<input name="shop_name" required></label>
      <label>Shop address<input name="shop_address" required></label>
      <label>Pincode (Tuticorin)<input name="pincode" required></label>
      <label>GSTIN (optional)<input name="gstin"></label>
      <label>UPI ID for payouts (optional)<input name="upi_id"></label>
      <button>Register</button></form>`,
    bind: ({ api, guard, signedIn }) => {
      $('#reg').onsubmit = (e) => {
        e.preventDefault();
        guard(async () => {
          const r = await api('POST', '/auth/register', { ...Object.fromEntries(new FormData(e.target)), role: 'seller' });
          toast('Registered. Waiting for admin approval.');
          signedIn(r.token);
        });
      };
    },
  },
  tabs: {
    Home: async ({ api, main }) => {
      const d = await api('GET', '/seller/summary');
      const stat = (label, value) => html`<div class="card stat"><span class="muted">${label}</span><b>${value}</b></div>`;
      main.innerHTML = html`<div class="grid">${stat('Open orders', d.open_orders)}${stat('Products', d.products)}${stat('Delivered orders', d.delivered)}
        ${stat('Sales', rs(d.sales))}${stat('Earnings after commission', rs(d.earnings))}${stat('Paid to you', rs(d.paid))}${stat('Balance due', rs(d.balance))}</div>`;
    },
    Products: async (ctx) => {
      const { api, main, actions, reload } = ctx;
      const list = await api('GET', '/seller/products');
      main.innerHTML = html`<button data-act="add">+ Add product</button>
        ${table(['Photo', 'Product', 'Price', 'Stock by size', 'Status', 'Actions'], list.map((p) => html`<tr>
          <td>${p.image_url ? html`<img class="thumb" src="${p.image_url}" alt="">` : ''}</td>
          <td>${p.name}<div class="muted">${p.category}</div></td><td>${rs(p.price)}</td>
          <td>${p.variants.map((v) => html`<div>${[v.size, v.color].filter(Boolean).join(' ')}: ${v.stock}</div>`)}</td>
          <td>${badge(p.admin_blocked ? 'blocked' : p.active ? 'active' : 'hidden')}</td>
          <td><button data-act="edit" data-id="${p.id}">Edit</button>
          <button class="alt" data-act="toggle" data-id="${p.id}" data-to="${p.active ? '' : '1'}">${p.active ? 'Hide' : 'Show'}</button></td></tr>`))}`;
      actions.add = () => productForm(ctx);
      actions.edit = (d) => productForm(ctx, list.find((p) => p.id === Number(d.id)));
      actions.toggle = async (d) => { await api('POST', `/seller/products/${d.id}/active`, { active: Boolean(d.to) }); reload(); };
    },
    Orders: async ({ api, main, actions, reload }) => {
      const list = await api('GET', '/seller/orders');
      main.innerHTML = table(['Order', 'Items', 'Deliver to', 'Amount', 'Status', 'Actions'], list.map((o) => orderRow(o, NEXT[o.status]
        ? html`<button data-act="move" data-id="${o.id}" data-to="${NEXT[o.status]}">Mark ${NEXT[o.status]}</button>
          ${o.status !== 'SHIPPED' ? html`<button class="alt" data-act="move" data-id="${o.id}" data-to="CANCELLED">Cancel</button>` : ''}` : '')));
      actions.move = async (d) => {
        if (d.to === 'CANCELLED' && !confirm('Cancel this order?')) return;
        await api('POST', `/seller/orders/${d.id}/status`, { status: d.to });
        reload();
      };
    },
    Account: async (ctx) => {
      const { api, main, guard } = ctx;
      main.innerHTML = '';
      const s = await api('GET', '/seller/profile');
      const field = (name, label) => html`<label>${label}<input name="${name}" value="${s[name] || ''}"></label>`;
      main.innerHTML = html`<form class="card" id="profile"><h3>Shop details</h3>${field('shop_name', 'Shop name')}${field('shop_address', 'Shop address')}
        ${field('gstin', 'GSTIN')}${field('upi_id', 'UPI ID for payouts')}<button>Save</button></form>`;
      $('#profile').onsubmit = (e) => { e.preventDefault(); guard(async () => { await api('PUT', '/seller/profile', Object.fromEntries(new FormData(e.target))); toast('Saved'); }); };
      passwordCard(main, ctx);
    },
  },
});
