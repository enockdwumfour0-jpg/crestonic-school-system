// Parent online payments, payment proofs, school review and platform fee settings.
// Loaded after the main script in index.html and uses its globals (sb, currentUserData, ...).
// Amounts, fees and permissions are all decided by the database and edge functions.
(function () {
  'use strict';

  const css = `
  .pay-card{background:var(--white);border:1px solid var(--border);border-radius:8px;padding:18px;margin-bottom:16px;}
  .pay-h{font-size:15px;font-weight:700;color:var(--text-main);margin-bottom:12px;}
  .pay-row{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--border);}
  .pay-row:first-of-type{border-top:0;}
  .pay-main{min-width:0;flex:1 1 200px;font-size:14px;font-weight:600;color:var(--text-main);overflow-wrap:anywhere;}
  .pay-sub{font-size:12px;font-weight:400;color:var(--text-muted);margin-top:3px;}
  .pay-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}
  .pay-btn{min-height:40px;padding:8px 16px;border:1px solid var(--border);background:var(--white);color:var(--text-main);border-radius:var(--radius-sm);font-family:inherit;font-size:13px;font-weight:600;cursor:pointer;}
  .pay-btn.primary{background:var(--navy);border-color:var(--navy);color:#fff;}
  .pay-btn:disabled{opacity:.6;cursor:default;}
  .pay-status{font-size:12px;font-weight:700;text-transform:capitalize;}
  .pay-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:16px;}
  .pay-stat{background:var(--white);border:1px solid var(--border);border-radius:var(--radius);padding:14px 16px;}
  .pay-stat b{display:block;font-size:20px;color:var(--text-main);overflow-wrap:anywhere;}
  .pay-stat span{font-size:12px;color:var(--text-muted);}
  .pay-field{display:block;margin-bottom:12px;font-size:12px;font-weight:600;color:var(--text-muted);}
  .pay-field input,.pay-field select,.pay-field textarea,.pay-filter{display:block;width:100%;margin-top:5px;min-height:42px;padding:9px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--white);color:var(--text-main);font-family:inherit;font-size:16px;}
  .pay-filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;}
  .pay-filters .pay-filter{width:auto;flex:1 1 160px;margin-top:0;font-size:14px;}
  .pay-overlay{position:fixed;inset:0;z-index:5000;background:rgba(15,31,61,.55);display:flex;align-items:center;justify-content:center;padding:16px;}
  .pay-dialog{background:var(--white);border-radius:var(--radius);width:100%;max-width:420px;max-height:calc(100vh - 32px);overflow-y:auto;padding:22px;}
  .pay-line{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid var(--border);font-size:14px;color:var(--text-muted);}
  .pay-line strong{color:var(--text-main);text-align:right;}
  .pay-msg{font-size:13px;margin:10px 0;color:#b91c1c;}
  .pay-msg.ok{color:#047857;}
  .pay-msg:empty{display:none;}
  #payParent .pay-stats{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;}
  #payParent .pay-stat{border-radius:8px;padding:12px 10px;}
  @media (max-width:768px){.pay-btn{min-height:44px;}#payParent .pay-stat b{font-size:14px;}#payParent .pay-card{padding:14px;}}`;
  document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);

  const $ = id => document.getElementById(id);
  const esc = v => escapeHtml(v);
  const money = v => '₵' + (Number(v) || 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const day = v => v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '--';
  const COLORS = { success: '#047857', approved: '#047857', active: '#047857', pending: '#b45309', failed: '#b91c1c', rejected: '#b91c1c' };
  const statusHtml = s => `<span class="pay-status" style="color:${COLORS[s] || 'var(--text-muted)'}">${esc(s === 'success' ? 'successful' : s)}</span>`;
  const chargeLabel = c => [c.category, c.term, c.academic_year].filter(Boolean).join(' · ');
  const empty = text => `<div class="empty-state">${esc(text)}</div>`;

  async function callFn(name, body) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error('Please sign in again.');
    let res, data;
    try {
      res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: 'Bearer ' + session.access_token },
        body: JSON.stringify(body)
      });
      data = await res.json();
    } catch (e) {
      throw new Error('Could not reach the server. Check your connection and try again.');
    }
    if (!res.ok || data.error) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  }

  // ── Dialog ──
  function dialog(title, html) {
    closeDialog();
    document.body.insertAdjacentHTML('beforeend', `<div class="pay-overlay" id="payOverlay">
      <div class="pay-dialog" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="pay-h">${esc(title)}</div>${html}
        <div class="pay-msg" id="payDialogMsg" role="alert"></div>
      </div></div>`);
  }
  function closeDialog() { $('payOverlay')?.remove(); }
  const dialogError = text => { const el = $('payDialogMsg'); if (el) el.textContent = text; };
  const actions = (label, id) => `<div class="pay-actions" style="justify-content:flex-end;margin-top:14px;">
    <button class="pay-btn" data-close>Cancel</button><button class="pay-btn primary" id="${id}">${esc(label)}</button></div>`;
  document.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeDialog(); });

  async function busy(button, work) {
    const label = button.textContent;
    button.disabled = true; button.textContent = 'Please wait...';
    try { await work(); }
    finally { button.disabled = false; button.textContent = label; }
  }

  // ══ PARENT ══
  const parent = { childId: null, charges: [], online: false, tx: [], proofs: [], notice: null };

  async function loadParent(child) {
    const box = $('payParent');
    if (!box) return;
    parent.childId = child.id;
    box.innerHTML = empty('Loading fees...');
    const [charges, account, tx, proofs] = await Promise.all([
      sb.rpc('crs_student_charges', { p_student: child.id }),
      sb.from('school_payment_accounts').select('online_payments_enabled').eq('school_id', currentUserData.school_id).maybeSingle(),
      sb.from('parent_payment_transactions').select('*').eq('student_id', child.id).order('created_at', { ascending: false }).limit(30),
      sb.from('payment_proofs').select('*').eq('student_id', child.id).order('created_at', { ascending: false }).limit(30)
    ]);
    if (parent.childId !== child.id) return;
    if (charges.error) { box.innerHTML = empty('Could not load fees. Please refresh the page.'); return; }
    parent.charges = charges.data || [];
    parent.online = !!account.data?.online_payments_enabled;
    parent.tx = tx.data || [];
    parent.proofs = proofs.data || [];

    const owed = parent.charges.reduce((s, c) => s + Number(c.balance), 0);
    const stat = $('parentStatFeeBalance');
    if (stat) { stat.textContent = money(owed); stat.style.color = owed > 0 ? '#ef4444' : '#10b981'; }
    const total = key => money(parent.charges.reduce((s, c) => s + Number(c[key]), 0));

    box.innerHTML = `
      ${parent.notice?.childId === child.id ? `<div class="pay-card pay-msg ${parent.notice.ok ? 'ok' : ''}" role="status">${esc(parent.notice.text)}</div>` : ''}
      <div class="pay-stats">
        <div class="pay-stat"><b>${total('assessed')}</b><span>Total fees</span></div>
        <div class="pay-stat"><b>${total('paid')}</b><span>Paid</span></div>
        <div class="pay-stat"><b>${money(owed)}</b><span>Outstanding</span></div>
      </div>
      <div class="pay-card">
        <div class="pay-h">Fees</div>
        ${parent.charges.length ? parent.charges.map((c, i) => `
          <div class="pay-row">
            <div class="pay-main">${esc(chargeLabel(c))}<div class="pay-sub">${money(c.paid)} paid of ${money(c.assessed)}</div></div>
            <div class="pay-actions">
              ${Number(c.balance) > 0
                ? `<strong>${money(c.balance)}</strong>${parent.online ? `<button class="pay-btn primary" data-pay="${i}">Pay</button>` : ''}`
                : statusHtml('paid')}
            </div>
          </div>`).join('') : empty('No fees have been set for this child yet.')}
        <div class="pay-row">
          <div class="pay-main pay-sub">${parent.online ? 'Already paid at a bank or by mobile money?' : 'Online payment is not yet available for this school.'}</div>
          <button class="pay-btn" id="payProofBtn">Upload proof of payment</button>
        </div>
      </div>
      ${parent.tx.length ? `<div class="pay-card"><div class="pay-h">Online payments</div>${parent.tx.map((t, i) => `
        <div class="pay-row">
          <div class="pay-main">${esc(t.category)} · ${money(t.gross_amount)}<div class="pay-sub">${day(t.created_at)} · ${esc(t.reference)}</div></div>
          <div class="pay-actions">${statusHtml(t.status)}
            ${t.status === 'pending' ? `<button class="pay-btn" data-check="${i}">Check status</button>` : ''}
            ${t.status === 'success' ? `<button class="pay-btn" data-receipt="${esc(t.id)}">Receipt</button>` : ''}
          </div>
        </div>`).join('')}</div>` : ''}
      ${parent.proofs.length ? `<div class="pay-card"><div class="pay-h">Payment proofs</div>${parent.proofs.map(p => `
        <div class="pay-row">
          <div class="pay-main">${money(p.amount)} · ${esc(p.payment_method || '')}<div class="pay-sub">${day(p.payment_date)}${p.reference_number ? ' · ' + esc(p.reference_number) : ''}${p.review_note ? '<br>School: ' + esc(p.review_note) : ''}</div></div>
          ${statusHtml(p.status)}
        </div>`).join('')}</div>` : ''}`;

    box.querySelectorAll('[data-pay]').forEach(b => b.onclick = () => startPayment(child, parent.charges[b.dataset.pay]));
    box.querySelectorAll('[data-check]').forEach(b => b.onclick = () => busy(b, async () => {
      await verify(parent.tx[b.dataset.check].reference, child.id);
      selectParentChild(child.id);
    }));
    box.querySelectorAll('[data-receipt]').forEach(b => b.onclick = () => {
      const fee = currentProfileFees.find(f => f.parent_transaction_id === b.dataset.receipt);
      if (fee) downloadReceiptPDF(fee.id);
    });
    $('payProofBtn').onclick = () => proofForm(child);

    // Receipts show what is still owed on that charge.
    currentProfileFees.forEach(f => {
      const c = parent.charges.find(c => c.category.toLowerCase() === String(f.category || 'Tuition').toLowerCase()
        && (c.academic_year || '') === (f.academic_year || '') && (!c.term || c.term === f.term));
      if (c) f._balance = Number(c.balance);
    });
  }

  function startPayment(child, charge) {
    parent.notice = null;
    dialog('Pay school fees', `
      <div class="pay-line"><span>Student</span><strong>${esc(child.full_name)}</strong></div>
      <div class="pay-line"><span>Fee</span><strong>${esc(chargeLabel(charge))}</strong></div>
      <div class="pay-line"><span>Outstanding</span><strong>${money(charge.balance)}</strong></div>
      <label class="pay-field" style="margin-top:14px;">Amount to pay (₵)
        <input id="payAmount" type="number" inputmode="decimal" min="1" step="0.01" max="${Number(charge.balance)}" value="${Number(charge.balance).toFixed(2)}"></label>
      ${actions('Continue', 'payContinue')}`);
    $('payContinue').onclick = e => busy(e.target, async () => {
      const amount = Math.round(Number($('payAmount').value) * 100) / 100;
      if (!(amount > 0) || amount > Number(charge.balance)) return dialogError('Enter an amount up to the outstanding balance.');
      try {
        const r = await callFn('parent-payment-init', {
          student_id: child.id, category: charge.category, amount,
          academic_year: charge.academic_year, term: charge.term
        });
        const extra = Number(r.gross_amount) - Number(r.fee_amount);
        dialog('Confirm payment', `
          <div class="pay-line"><span>Student</span><strong>${esc(r.student_name)}</strong></div>
          <div class="pay-line"><span>Fee</span><strong>${esc(chargeLabel(charge))}</strong></div>
          <div class="pay-line"><span>Amount</span><strong>${money(r.fee_amount)}</strong></div>
          ${extra > 0 ? `<div class="pay-line"><span>Transaction fee</span><strong>${money(extra)}</strong></div>` : ''}
          <div class="pay-line"><span>You pay</span><strong>${money(r.gross_amount)}</strong></div>
          <div class="pay-sub" style="margin-top:10px;">Payment is completed on Paystack's secure page. Reference ${esc(r.reference)}</div>
          ${actions('Pay ' + money(r.gross_amount), 'payGo')}`);
        $('payGo').onclick = () => {
          if (/^https:\/\/checkout\.paystack\.com\//.test(r.authorization_url)) window.location.assign(r.authorization_url);
          else dialogError('Could not open the payment page.');
        };
      } catch (err) { dialogError(err.message); }
    });
  }

  async function verify(reference, childId) {
    try {
      await callFn('parent-payment-verify', { reference });
      parent.notice = { childId, ok: true, text: 'Payment successful. Your receipt is ready below.' };
    } catch (err) {
      parent.notice = { childId, ok: false, text: err.message };
    }
  }

  // Runs once when Paystack sends the parent back to the app.
  async function handleReturn() {
    const ref = new URLSearchParams(location.search).get('reference');
    if (!ref || !/^CSS-\d{4}-[A-Z0-9]+$/.test(ref) || currentUserData?.role !== 'parent') return;
    history.replaceState(null, '', location.pathname);
    const { data } = await sb.from('parent_payment_transactions').select('student_id').eq('reference', ref).maybeSingle();
    if (!data) return;
    await verify(ref, data.student_id);
    api.tab = 'fees';
    selectParentChild(data.student_id);
  }

  function proofForm(child) {
    const owed = parent.charges.filter(c => Number(c.balance) > 0);
    dialog('Upload proof of payment', `
      <div class="pay-sub" style="margin-bottom:12px;">For ${esc(child.full_name)}. The school checks it before your balance changes.</div>
      <label class="pay-field">Fee<select id="proofCharge">
        ${owed.map((c, i) => `<option value="${i}">${esc(chargeLabel(c))} (${money(c.balance)})</option>`).join('')}
        <option value="">Other / not listed</option></select></label>
      <label class="pay-field">Amount paid (₵)<input id="proofAmount" type="number" inputmode="decimal" min="1" step="0.01"></label>
      <label class="pay-field">Date paid<input id="proofDate" type="date" max="${new Date().toISOString().slice(0, 10)}"></label>
      <label class="pay-field">Method<select id="proofMethod"><option>Bank Transfer</option><option>Bank Deposit</option><option>Mobile Money</option></select></label>
      <label class="pay-field">Reference number<input id="proofRef" maxlength="80"></label>
      <label class="pay-field">Note (optional)<textarea id="proofNote" maxlength="400" rows="2"></textarea></label>
      <label class="pay-field">Photo or PDF of the receipt<input id="proofFile" type="file" accept="image/jpeg,image/png,image/webp,application/pdf"></label>
      ${actions('Send to school', 'proofSend')}`);
    $('proofSend').onclick = e => busy(e.target, async () => {
      const charge = $('proofCharge').value === '' ? null : owed[$('proofCharge').value];
      const amount = Math.round(Number($('proofAmount').value) * 100) / 100;
      const date = $('proofDate').value, ref = $('proofRef').value.trim(), file = $('proofFile').files[0];
      if (!(amount > 0)) return dialogError('Enter the amount you paid.');
      if (!date) return dialogError('Choose the date you paid.');
      if (!ref) return dialogError('Enter the reference number on your receipt.');
      if (!file) return dialogError('Attach a photo or PDF of the receipt.');
      if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)) return dialogError('Attach a JPG, PNG, WebP or PDF file.');
      try {
        const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }[file.type];
        const path = await uploadDocumentToStorage('payment-proofs', `${currentUserData.school_id}/${child.id}-${crypto.randomUUID()}.${ext}`, file, 8);
        const { error } = await sb.from('payment_proofs').insert([{
          school_id: currentUserData.school_id, student_id: child.id, parent_email: currentUserData.email,
          amount, payment_date: date, payment_method: $('proofMethod').value, reference_number: ref,
          note: $('proofNote').value.trim() || null, proof_file_path: path, status: 'pending',
          category: charge?.category || null, academic_year: charge?.academic_year || null, term: charge?.term || null
        }]);
        if (error) throw new Error(/Too many proofs/.test(error.message) ? error.message : 'Could not send the proof. Please try again.');
        closeDialog();
        parent.notice = { childId: child.id, ok: true, text: 'Proof sent. The school will review it.' };
        selectParentChild(child.id);
      } catch (err) { dialogError(err.message); }
    });
  }

  // ══ SCHOOL (admin and accountant) ══
  const school = { tx: [], proofs: [], charges: [] };

  async function loadSchool() {
    const root = $('paySchool');
    const isAdmin = currentUserData.role === 'admin';
    const canReview = isAdmin || (hasPermission('view_fees') && hasPermission('record_payments'));
    root.innerHTML = empty('Loading payments...');
    const sid = currentUserData.school_id;
    const [tx, proofs, account, categories] = await Promise.all([
      sb.from('parent_payment_transactions').select('*, students(full_name)').eq('school_id', sid).order('created_at', { ascending: false }).limit(500),
      sb.from('payment_proofs').select('*, students(full_name)').eq('school_id', sid).order('created_at', { ascending: false }).limit(200),
      sb.from('school_payment_accounts').select('*').eq('school_id', sid).maybeSingle(),
      sb.from('fee_categories').select('name').eq('school_id', sid).order('name')
    ]);
    if (tx.error || proofs.error) { root.innerHTML = empty('Could not load payments. Please refresh the page.'); return; }
    school.tx = tx.data || [];
    school.proofs = proofs.data || [];
    school.categories = (categories.data || []).map(c => c.name);

    const done = school.tx.filter(t => t.status === 'success');
    const now = new Date();
    const since = start => done.filter(t => new Date(t.verified_at) >= start).reduce((s, t) => s + Number(t.fee_amount), 0);
    const count = s => school.tx.filter(t => t.status === s).length;
    const waiting = school.proofs.filter(p => p.status === 'pending');

    root.innerHTML = `
      <div class="pay-stats">
        <div class="pay-stat"><b>${money(since(new Date(now.getFullYear(), now.getMonth(), now.getDate())))}</b><span>Online today</span></div>
        <div class="pay-stat"><b>${money(since(new Date(now.getFullYear(), now.getMonth(), 1)))}</b><span>Online this month</span></div>
        <div class="pay-stat"><b>${done.length}</b><span>Successful</span></div>
        <div class="pay-stat"><b>${count('pending')}</b><span>Pending</span></div>
        <div class="pay-stat"><b>${count('failed')}</b><span>Failed</span></div>
      </div>
      <div class="pay-card">
        <div class="pay-h">Payment proofs waiting for review (${waiting.length})</div>
        ${waiting.length ? waiting.map(p => `
          <div class="pay-row">
            <div class="pay-main">${esc(p.students?.full_name || 'Student')} · ${money(p.amount)}
              <div class="pay-sub">${esc([p.category || 'Fee not stated', p.term, p.payment_method].filter(Boolean).join(' · '))}<br>
              Paid ${day(p.payment_date)} · Ref ${esc(p.reference_number || '--')} · ${esc(p.parent_email)}${p.note ? '<br>' + esc(p.note) : ''}</div></div>
            <div class="pay-actions">
              <button class="pay-btn" data-view="${esc(p.id)}">View proof</button>
              ${canReview ? `<button class="pay-btn" data-reject="${esc(p.id)}">Reject</button><button class="pay-btn primary" data-approve="${esc(p.id)}">Approve</button>` : ''}
            </div>
          </div>`).join('') : empty('Nothing to review.')}
      </div>
      <div class="pay-card">
        <div class="pay-h">Online transactions</div>
        <div class="pay-filters">
          <input class="pay-filter" id="paySearch" placeholder="Search student, parent, reference or fee" aria-label="Search transactions">
          <select class="pay-filter" id="payStatus" aria-label="Status"><option value="">All statuses</option><option value="success">Successful</option><option value="pending">Pending</option><option value="failed">Failed</option></select>
          <input class="pay-filter" id="payDate" type="date" aria-label="Date">
        </div>
        <div id="payTxList"></div>
      </div>
      ${isAdmin ? accountCard(account.data) : ''}`;

    const draw = () => {
      const q = $('paySearch').value.trim().toLowerCase(), s = $('payStatus').value, d = $('payDate').value;
      const list = school.tx.filter(t => (!s || t.status === s) && (!d || String(t.created_at).startsWith(d))
        && (!q || [t.students?.full_name, t.parent_email, t.reference, t.category].join(' ').toLowerCase().includes(q)));
      $('payTxList').innerHTML = list.length ? list.slice(0, 100).map(t => `
        <div class="pay-row">
          <div class="pay-main">${esc(t.students?.full_name || 'Student')} · ${money(t.fee_amount)}
            <div class="pay-sub">${esc(t.category)} · ${day(t.created_at)} · ${esc(t.reference)}<br>${esc(t.parent_email)}${t.status === 'success' ? ' · School receives ' + money(t.school_settlement_amount) : ''}</div></div>
          ${statusHtml(t.status)}
        </div>`).join('') : empty('No transactions found.');
    };
    ['paySearch', 'payStatus', 'payDate'].forEach(id => $(id).oninput = draw);
    draw();

    const proof = id => school.proofs.find(p => p.id === id);
    root.querySelectorAll('[data-view]').forEach(b => b.onclick = () => viewProof(proof(b.dataset.view)));
    root.querySelectorAll('[data-approve]').forEach(b => b.onclick = () => review(proof(b.dataset.approve), true));
    root.querySelectorAll('[data-reject]').forEach(b => b.onclick = () => review(proof(b.dataset.reject), false));
    if (isAdmin) wireAccount(account.data);
  }

  async function viewProof(p) {
    const tab = window.open('', '_blank'); // opened now so the browser does not block it
    const { data, error } = await sb.storage.from('payment-proofs').createSignedUrl(p.proof_file_path, 300);
    if (error || !data) { tab?.close(); alert('Could not open the proof.'); return; }
    if (tab) { tab.opener = null; tab.location = data.signedUrl; } else window.location.assign(data.signedUrl);
  }

  function review(p, approve) {
    const options = [...new Set([p.category, ...school.categories].filter(Boolean))];
    dialog(approve ? 'Approve payment' : 'Reject payment proof', `
      <div class="pay-line"><span>Student</span><strong>${esc(p.students?.full_name || '')}</strong></div>
      <div class="pay-line" style="margin-bottom:12px;"><span>Amount</span><strong>${money(p.amount)}</strong></div>
      ${approve ? `<div class="pay-sub" style="margin-bottom:12px;">Check that the money has reached the school before approving. This records a payment.</div>
        <label class="pay-field">Record it against<select id="reviewCategory">${options.map(o => `<option>${esc(o)}</option>`).join('')}</select></label>` : ''}
      <label class="pay-field">${approve ? 'Note (optional)' : 'Reason shown to the parent'}<textarea id="reviewNote" rows="2" maxlength="300"></textarea></label>
      ${actions(approve ? 'Approve' : 'Reject', 'reviewGo')}`);
    $('reviewGo').onclick = e => busy(e.target, async () => {
      const { error } = await sb.rpc('crs_review_payment_proof', {
        p_proof: p.id, p_approve: approve, p_note: $('reviewNote').value.trim(),
        p_category: approve ? $('reviewCategory').value : null, p_academic_year: null, p_term: null
      });
      if (error) return dialogError(error.message);
      closeDialog();
      loadSchool();
    });
  }

  function accountCard(a) {
    const ready = !!a?.paystack_subaccount_code;
    return `<div class="pay-card">
      <div class="pay-h">Payment account</div>
      ${ready ? `
        <div class="pay-line"><span>Account name</span><strong>${esc(a.business_name)}</strong></div>
        <div class="pay-line"><span>Settles to</span><strong>${esc(a.settlement_bank_name)} ending ${esc(a.account_number_last4)}</strong></div>
        <div class="pay-line"><span>Provider</span><strong>Paystack</strong></div>
        <div class="pay-line"><span>Verification</span><strong>${statusHtml(a.status)}</strong></div>
        <div class="pay-row"><div class="pay-main">Online payments are ${a.online_payments_enabled ? 'on' : 'off'}</div>
          <div class="pay-actions"><button class="pay-btn" id="payAccountEdit">Change account</button>
          <button class="pay-btn primary" id="payAccountToggle">${a.online_payments_enabled ? 'Turn off' : 'Turn on'}</button></div></div>`
      : `<div class="pay-row"><div class="pay-main">Add the bank or mobile money account that should receive parents' payments.</div>
          <button class="pay-btn primary" id="payAccountEdit">Set up account</button></div>`}
    </div>`;
  }

  function wireAccount(a) {
    $('payAccountEdit').onclick = accountForm;
    const toggle = $('payAccountToggle');
    if (toggle) toggle.onclick = () => busy(toggle, async () => {
      try { await callFn('school-payment-onboarding', { action: 'toggle_enabled', enabled: !a.online_payments_enabled }); loadSchool(); }
      catch (err) { alert(err.message); }
    });
  }

  function accountForm() {
    let banks = [], verified = '';
    dialog('Payment account', `
      <label class="pay-field">Account type<select id="accType"><option value="ghipss">Bank account</option><option value="mobile_money">Mobile money</option></select></label>
      <label class="pay-field">Bank or network<select id="accBank"></select></label>
      <label class="pay-field">Account or wallet number<input id="accNumber" inputmode="numeric" maxlength="20"></label>
      <label class="pay-field">School or business name<input id="accName" maxlength="100"></label>
      <div class="pay-msg ok" id="accHolder"></div>
      ${actions('Check account', 'accGo')}`);
    const reset = () => { verified = ''; $('accHolder').textContent = ''; $('accGo').textContent = 'Check account'; dialogError(''); };
    const loadBanks = async () => {
      reset();
      $('accBank').innerHTML = '<option value="">Loading...</option>';
      try {
        banks = (await callFn('school-payment-onboarding', { action: 'list_banks', type: $('accType').value })).banks || [];
        $('accBank').innerHTML = '<option value="">Choose</option>' + banks.map((b, i) => `<option value="${i}">${esc(b.name)}</option>`).join('');
      } catch (err) { $('accBank').innerHTML = ''; dialogError(err.message); }
    };
    $('accType').onchange = loadBanks;
    $('accBank').onchange = reset;
    $('accNumber').oninput = reset;
    $('accGo').onclick = async e => {
      const button = e.target, bank = banks[$('accBank').value], number = $('accNumber').value.replace(/\s/g, ''), name = $('accName').value.trim();
      if (!bank || !number || !name) return dialogError('Choose a bank, and enter the number and name.');
      dialogError('');
      button.disabled = true;
      try {
        if (!verified) {
          const r = await callFn('school-payment-onboarding', { action: 'resolve_account', bank_code: bank.code, account_number: number });
          verified = r.account_name;
          $('accHolder').textContent = 'Account holder: ' + verified + '. Save only if this is the school\'s account.';
          button.textContent = 'Save account';
        } else {
          await callFn('school-payment-onboarding', { action: 'create_subaccount', business_name: name, bank_code: bank.code, bank_name: bank.name, account_number: number });
          closeDialog();
          loadSchool();
        }
      } catch (err) { dialogError(err.message); }
      button.disabled = false;
    };
    loadBanks();
  }

  // ══ SUPER ADMIN ══
  const PAYSTACK_GH_RATE = 1.95; // Paystack Ghana local charge, percent

  async function loadPlatform() {
    const root = $('payPlatform');
    root.innerHTML = empty('Loading payments...');
    const [tx, accounts, config, schools] = await Promise.all([
      sb.from('parent_payment_transactions').select('school_id, status, gross_amount, platform_fee_amount, provider_fee_amount, school_settlement_amount').order('created_at', { ascending: false }).limit(5000),
      sb.from('school_payment_accounts').select('school_id, online_payments_enabled, status'),
      sb.from('payment_fee_config').select('*').eq('is_active', true).order('effective_date', { ascending: false }).limit(1).maybeSingle(),
      sb.from('schools').select('id, name')
    ]);
    if (tx.error) { root.innerHTML = empty('Could not load payments. Please refresh the page.'); return; }
    const all = tx.data || [], done = all.filter(t => t.status === 'success');
    const sum = (list, key) => list.reduce((s, t) => s + Number(t[key] || 0), 0);
    const count = s => all.filter(t => t.status === s).length;
    const enabled = (accounts.data || []).filter(a => a.online_payments_enabled).length;
    const names = Object.fromEntries((schools.data || []).map(s => [s.id, s.name]));
    const ids = [...new Set([...(accounts.data || []).map(a => a.school_id), ...done.map(t => t.school_id)])];
    const c = config.data || { percentage_fee: 0, fixed_fee: 0, fee_bearer: 'school', min_fee: null, max_fee: null };
    const field = (id, label, value) => `<label class="pay-field">${label}<input id="${id}" type="number" min="0" step="0.01" value="${value ?? ''}"></label>`;

    root.innerHTML = `
      <div class="pay-stats">
        <div class="pay-stat"><b>${money(sum(done, 'gross_amount'))}</b><span>School payment volume</span></div>
        <div class="pay-stat"><b>${money(sum(done, 'platform_fee_amount'))}</b><span>Crestonic transaction fees</span></div>
        <div class="pay-stat"><b>${money(sum(done, 'provider_fee_amount'))}</b><span>Paystack charges</span></div>
        <div class="pay-stat"><b>${money(sum(done, 'school_settlement_amount'))}</b><span>Schools receive</span></div>
        <div class="pay-stat"><b>${done.length} / ${count('pending')} / ${count('failed')}</b><span>Successful / pending / failed</span></div>
        <div class="pay-stat"><b>${enabled}</b><span>Schools accepting payments</span></div>
      </div>
      <div class="pay-card">
        <div class="pay-h">By school</div>
        ${ids.length ? ids.map(id => {
          const list = done.filter(t => t.school_id === id);
          const a = (accounts.data || []).find(a => a.school_id === id);
          return `<div class="pay-row"><div class="pay-main">${esc(names[id] || 'School')}
            <div class="pay-sub">Volume ${money(sum(list, 'gross_amount'))} · Fees ${money(sum(list, 'platform_fee_amount'))} · Receives ${money(sum(list, 'school_settlement_amount'))}</div></div>
            ${statusHtml(a?.online_payments_enabled ? 'active' : 'off')}</div>`;
        }).join('') : empty('No school has set up online payments yet.')}
      </div>
      <div class="pay-card" style="max-width:520px;">
        <div class="pay-h">Transaction fee</div>
        ${field('cfgPct', 'Percentage (%)', c.percentage_fee)}
        ${field('cfgFixed', 'Fixed fee (₵)', c.fixed_fee)}
        <label class="pay-field">Who pays<select id="cfgBearer">
          ${[['school', 'School'], ['parent', 'Parent'], ['split', 'Split equally']].map(([v, l]) => `<option value="${v}" ${c.fee_bearer === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        ${field('cfgMin', 'Minimum fee (₵, optional)', c.min_fee)}
        ${field('cfgMax', 'Maximum fee (₵, optional)', c.max_fee)}
        <div class="pay-msg" id="cfgWarn"></div>
        <button class="pay-btn primary" id="cfgSave">Save fee</button>
        <div class="pay-msg" id="cfgMsg" role="alert"></div>
      </div>`;

    const warn = () => {
      $('cfgWarn').textContent = Number($('cfgPct').value) < PAYSTACK_GH_RATE
        ? `Paystack charges ${PAYSTACK_GH_RATE}% and it is taken from Crestonic's account. A percentage below this can lose money on each payment.` : '';
    };
    $('cfgPct').oninput = warn;
    warn();
    $('cfgSave').onclick = e => busy(e.target, async () => {
      const num = id => $(id).value === '' ? null : Number($(id).value);
      const row = { percentage_fee: num('cfgPct') || 0, fixed_fee: num('cfgFixed') || 0, fee_bearer: $('cfgBearer').value, min_fee: num('cfgMin'), max_fee: num('cfgMax') };
      const msg = $('cfgMsg');
      msg.className = 'pay-msg';
      if (row.percentage_fee > 100 || [row.percentage_fee, row.fixed_fee, row.min_fee, row.max_fee].some(v => v !== null && !(v >= 0))
        || (row.min_fee !== null && row.max_fee !== null && row.min_fee > row.max_fee)) { msg.textContent = 'Check the amounts.'; return; }
      // A new row each time keeps the pricing history. The newest active row is used.
      const { data, error } = await sb.from('payment_fee_config')
        .insert([{ ...row, is_active: true, effective_date: new Date().toISOString() }]).select('id').single();
      if (error) { msg.textContent = 'Could not save the fee.'; return; }
      await sb.from('payment_fee_config').update({ is_active: false }).neq('id', data.id);
      logAudit('Payment Fee Changed', `${row.percentage_fee}% + ₵${row.fixed_fee}, paid by ${row.fee_bearer}`);
      msg.className = 'pay-msg ok';
      msg.textContent = 'Saved. It applies to new payments.';
    });
  }

  const api = window.PayUI = { tab: null, loadParent, handleReturn, loadSchool, loadPlatform };
})();
