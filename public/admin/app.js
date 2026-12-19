const users = (role) => async ({ api, main, actions, reload }) => {
  const list = await api('GET', `/admin/users?role=${role}`);
  const isSeller = role === 'seller';
  main.innerHTML = table(
    isSeller ? ['Shop', 'Owner', 'Status', 'Money (delivered orders)', 'Actions'] : ['Name', 'Mobile', 'Status', 'Joined', 'Actions'],
    list.map((u) => {
      const buttons = html`
        ${u.status !== 'active' ? html`<button data-act="status" data-id="${u.id}" data-status="active">${u.status === 'pending' ? 'Approve' : 'Unblock'}</button>` : ''}
        ${u.status !== 'blocked' ? html`<button class="alt" data-act="status" data-id="${u.id}" data-status="blocked">Block</button>` : ''}
        <button class="alt" data-act="reset" data-id="${u.id}">Reset password</button>`;
      return isSeller
        ? html`<tr><td><b>${u.shop_name}</b><div class="muted">${u.shop_address} - ${u.pincode}<br>GSTIN: ${u.gstin || '-'}<br>UPI: ${u.upi_id || '-'}</div></td>
          <td>${u.name}<div class="muted">${u.phone}</div></td><td>${badge(u.status)}</td>
          <td>Sales ${rs(u.sales)}<br>Earned ${rs(u.earnings)}<br>Paid ${rs(u.paid)}<br><b>Due ${rs(u.balance)}</b></td>
          <td>${buttons}${u.balance > 0 ? html`<button data-act="payout" data-id="${u.id}" data-due="${u.balance}">Record payout</button>` : ''}</td></tr>`
        : html`<tr><td>${u.name}</td><td>${u.phone}</td><td>${badge(u.status)}</td><td>${date(u.created_at)}</td><td>${buttons}</td></tr>`;
    }),
  );
  actions.status = async (d) => { await api('POST', `/admin/users/${d.id}/status`, { status: d.status }); reload(); };
  actions.reset = async (d) => {
    const password = prompt('New password for this user (8+ characters)');
    if (password) { await api('POST', `/admin/users/${d.id}/password`, { password }); toast('Password reset'); }
  };
  actions.payout = async (d) => {
    const amount = prompt('Amount you have paid to this seller (₹)', d.due);
    if (!amount) return;
    await api('POST', '/admin/payouts', { seller_id: Number(d.id), amount, note: prompt('Note / transaction ID (optional)') || '' });
    reload();
  };
};

startPanel({
  role: 'admin',
  title: 'TutiMart Admin',
  tabs: {
    Dashboard: async ({ api, main }) => {
      const d = await api('GET', '/admin/dashboard');
      const stat = (label, value) => html`<div class="card stat"><span class="muted">${label}</span><b>${value}</b></div>`;
      main.innerHTML = html`<div class="grid">
        ${stat('Sellers waiting approval', d.sellers_pending)}${stat('Google Pay to verify', d.payments_to_verify)}${stat('Refunds due', d.refunds_due)}
        ${stat('Open orders', d.open_orders)}${stat('Delivered sales', rs(d.delivered_sales))}${stat('Commission earned', rs(d.commission_earned))}
        ${stat('Customers', d.customers)}${stat('Sellers', d.sellers)}${stat('Products', d.products)}</div>`;
    },
    Sellers: users('seller'),
    Customers: users('customer'),
    Orders: async ({ api, main, actions, reload }) => {
      const list = await api('GET', '/admin/orders');
      main.innerHTML = table(['Order', 'Items', 'Deliver to', 'Amount', 'Status', 'Actions'], list.map((o) => orderRow(o, NEXT[o.status]
        ? html`<button data-act="move" data-id="${o.id}" data-to="${NEXT[o.status]}">Mark ${NEXT[o.status]}</button>
          <button class="alt" data-act="move" data-id="${o.id}" data-to="CANCELLED">Cancel</button>
          <div class="muted">Checkout #${o.checkout_id} total ${rs(o.checkout_total)} (delivery ${rs(o.delivery_fee)})</div>`
        : html`<span class="muted">Checkout #${o.checkout_id}</span>`)));
      actions.move = async (d) => {
        if (d.to === 'CANCELLED' && !confirm('Cancel this order?')) return;
        await api('POST', `/admin/orders/${d.id}/status`, { status: d.to });
        reload();
      };
    },
    Payments: async ({ api, main, actions, reload }) => {
      const list = await api('GET', '/admin/payments');
      main.innerHTML = html`<div class="card">Before approving, open your bank / Google Pay for Business app and check that the <b>same UTR and exact amount</b> was received. A number typed by a customer is not proof of payment.</div>
        ${table(['Checkout', 'Customer', 'Amount', 'UTR', 'Status', 'Actions'], list.map((p) => html`<tr>
          <td>#${p.id}<div class="muted">${date(p.created_at)}</div></td><td>${p.name}<div class="muted">${p.phone}</div></td>
          <td>${rs(p.total)}</td><td>${p.utr || '-'}</td><td>${badge(p.payment_status)}</td>
          <td>${p.payment_status === 'SUBMITTED' ? html`<button data-act="verify" data-id="${p.id}" data-yes="1">Money received</button>
            <button class="alt" data-act="verify" data-id="${p.id}">Not received</button>` : ''}
          ${p.refund_due > 0 ? html`<button data-act="refunded" data-id="${p.id}" data-due="${p.refund_due}">Refund ${rs(p.refund_due)} sent</button>` : ''}
          ${p.refunded > 0 ? html`<div class="muted">Refunded ${rs(p.refunded)}</div>` : ''}</td></tr>`))}`;
      actions.verify = async (d) => {
        if (!confirm(d.yes ? 'Have you seen this money in your account?' : 'Reject this payment?')) return;
        await api('POST', `/admin/payments/${d.id}/verify`, { approve: Boolean(d.yes) });
        reload();
      };
      actions.refunded = async (d) => {
        if (!confirm(`Confirm you have already sent ₹${d.due} back to the customer`)) return;
        await api('POST', `/admin/payments/${d.id}/refunded`);
        reload();
      };
    },
    Products: async ({ api, main, actions, reload }) => {
      const list = await api('GET', '/admin/products');
      main.innerHTML = table(['Photo', 'Product', 'Shop', 'Price', 'Stock', 'Status', 'Action'], list.map((p) => html`<tr>
        <td>${p.image_url ? html`<img class="thumb" src="${p.image_url}" alt="">` : ''}</td>
        <td>${p.name}<div class="muted">${p.category}</div></td><td>${p.shop_name}</td><td>${rs(p.price)}</td><td>${p.stock}</td>
        <td>${badge(p.admin_blocked ? 'blocked' : p.active ? 'active' : 'hidden by seller')}</td>
        <td><button class="alt" data-act="block" data-id="${p.id}" data-to="${p.admin_blocked ? '' : '1'}">${p.admin_blocked ? 'Unblock' : 'Block'}</button></td></tr>`));
      actions.block = async (d) => { await api('POST', `/admin/products/${d.id}/block`, { blocked: Boolean(d.to) }); reload(); };
    },
    'Categories & Areas': async ({ api, main, actions, reload, guard }) => {
      const [cats, pins] = await Promise.all([api('GET', '/admin/categories'), api('GET', '/admin/pincodes')]);
      const toggle = (act, id, active) => html`<button class="alt" data-act="${act}" data-id="${id}" data-to="${active ? '' : '1'}">${active ? 'Turn off' : 'Turn on'}</button>`;
      main.innerHTML = html`<h3>Categories</h3>
        <form class="card" id="cat"><label>New category<input name="name" required></label><button>Add category</button></form>
        ${table(['Name', 'Status', ''], cats.map((c) => html`<tr><td>${c.name}</td><td>${badge(c.active ? 'active' : 'blocked')}</td><td>${toggle('cat', c.id, c.active)}</td></tr>`))}
        <h3>Delivery pincodes</h3>
        <form class="card" id="pin"><div class="grid"><label>Pincode<input name="pincode" required></label><label>Area name<input name="area" required></label></div><button>Add pincode</button></form>
        ${table(['Pincode', 'Area', 'Status', ''], pins.map((p) => html`<tr><td>${p.pincode}</td><td>${p.area}</td><td>${badge(p.active ? 'active' : 'blocked')}</td><td>${toggle('pin', p.pincode, p.active)}</td></tr>`))}`;
      for (const [id, path] of [['cat', '/admin/categories'], ['pin', '/admin/pincodes']]) {
        $(`#${id}`).onsubmit = (e) => { e.preventDefault(); guard(async () => { await api('POST', path, Object.fromEntries(new FormData(e.target))); reload(); }); };
      }
      actions.cat = async (d) => { await api('POST', `/admin/categories/${d.id}/active`, { active: Boolean(d.to) }); reload(); };
      actions.pin = async (d) => { await api('POST', `/admin/pincodes/${d.id}/active`, { active: Boolean(d.to) }); reload(); };
    },
    Settings: async (ctx) => {
      const { api, main, guard } = ctx;
      const s = await api('GET', '/admin/settings');
      const field = (name, label) => html`<label>${label}<input name="${name}" value="${s[name]}"></label>`;
      main.innerHTML = html`<form class="card" id="set"><h3>Business settings</h3>
        ${field('business_name', 'Business name')}${field('upi_id', 'Your UPI ID for Google Pay (leave empty to turn Google Pay off)')}
        ${field('support_phone', 'Support mobile number')}${field('delivery_fee', 'Delivery fee (₹)')}
        ${field('free_delivery_above', 'Free delivery for orders from (₹)')}${field('commission_pct', 'Commission from sellers (%)')}
        <button>Save settings</button></form>`;
      $('#set').onsubmit = (e) => { e.preventDefault(); guard(async () => { await api('PUT', '/admin/settings', Object.fromEntries(new FormData(e.target))); toast('Saved'); }); };
      passwordCard(main, ctx);
    },
  },
});
