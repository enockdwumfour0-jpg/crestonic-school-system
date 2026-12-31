// API keys for Gold schools, on the Settings page. Head administrator only.
const apiEsc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function loadApiAccess() {
  const card = document.getElementById('apiAccessCard');
  const { data, error } = await sb.rpc('crs_api_info');
  if (error || !data || (!data.enabled && !data.keys.length)) { card.style.display = 'none'; return; }
  card.style.display = 'block';
  document.getElementById('apiBaseUrl').textContent = SUPABASE_URL + '/functions/v1/api';
  const day = d => d ? new Date(d).toLocaleDateString('en-GB') : 'never';
  document.getElementById('apiKeyList').innerHTML = data.keys.map(k => `
    <div style="display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--border);">
      <div style="min-width:0;"><div style="font-size:14px;font-weight:700;color:var(--text-main);">${apiEsc(k.name)} <code>${apiEsc(k.prefix)}…</code></div>
      <div style="font-size:12px;color:var(--text-muted);">${apiEsc(k.scopes.join(', '))} · created ${day(k.created_at)} · last used ${day(k.last_used_at)} · ${Number(k.today)} requests today</div></div>
      <div style="display:flex;gap:6px;">
        <button type="button" class="dh-btn" data-id="${apiEsc(k.id)}" data-name="${apiEsc(k.name)}" data-scopes="${apiEsc(k.scopes.join(','))}" onclick="regenerateApiKey(this)">Replace</button>
        <button type="button" class="dh-btn" data-id="${apiEsc(k.id)}" data-name="${apiEsc(k.name)}" onclick="revokeApiKey(this)">Revoke</button>
      </div>
    </div>`).join('') || '<div class="empty-state">No keys yet.</div>';
}

function showApiKey(key) {
  document.getElementById('apiNewKey').style.display = key ? 'block' : 'none';
  document.getElementById('apiNewKeyValue').textContent = key || '';
}

async function createApiKey(name, scopes) {
  name = name ?? document.getElementById('apiKeyName').value.trim();
  scopes = scopes ?? [...document.querySelectorAll('.api-scope:checked')].map(b => b.value);
  if (!name || !scopes.length) { alert('Give the key a name and choose what it can read.'); return; }
  const { data, error } = await sb.rpc('crs_api_create_key', { p_name: name, p_scopes: scopes });
  if (error) { alert(error.code === 'P0001' ? error.message : 'The key could not be created.'); return; }
  logAudit('API Key Created', `${name} (${scopes.join(', ')})`);
  document.getElementById('apiKeyName').value = '';
  showApiKey(data);
  await loadApiAccess();
}

async function revokeKeyById(id, name) {
  const { error } = await sb.rpc('crs_api_revoke_key', { p_id: id });
  if (error) { alert('The key could not be revoked.'); return false; }
  logAudit('API Key Revoked', name);
  return true;
}

async function revokeApiKey(button) {
  if (!confirm(`Revoke "${button.dataset.name}"? Anything using it stops working at once.`)) return;
  showApiKey('');
  await revokeKeyById(button.dataset.id, button.dataset.name);
  await loadApiAccess();
}

async function regenerateApiKey(button) {
  const { id, name, scopes } = button.dataset;
  if (!confirm(`Replace "${name}"? The old key stops working at once.`)) return;
  showApiKey('');
  if (await revokeKeyById(id, name)) await createApiKey(name, scopes.split(','));
}
