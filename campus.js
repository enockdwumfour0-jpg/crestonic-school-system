// Multi-campus: the campus picker in the top bar and the head administrator's campus screen.
// The database does the limiting; this file only offers the choices.
let campusInfo = null;

const campusEsc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const campusOptions = (selected, none) => `<option value="">${campusEsc(none)}</option>` +
  campusInfo.campuses.map(c => `<option value="${campusEsc(c.id)}"${c.id === selected ? ' selected' : ''}>${campusEsc(c.name)}</option>`).join('');

async function initCampuses() {
  const bar = document.getElementById('campusBar');
  bar.style.display = 'none';
  const { data, error } = await sb.rpc('crs_campus_info');
  campusInfo = error ? null : data;
  if (!campusInfo) return;
  const { campuses, fixed, viewing, manage, enabled } = campusInfo;
  const select = document.getElementById('campusSelect');
  const button = document.getElementById('campusManageBtn');
  select.style.display = campuses.length ? '' : 'none';
  if (fixed) {
    select.innerHTML = campuses.map(c => `<option>${campusEsc(c.name)}</option>`).join('');
    select.disabled = true;
  } else {
    select.innerHTML = campusOptions(viewing, 'All campuses');
    select.disabled = false;
  }
  button.style.display = manage && (enabled || campuses.length) ? '' : 'none';
  if (campuses.length || (manage && enabled)) bar.style.display = 'flex';
}

async function changeCampusView(id) {
  const { error } = await sb.rpc('crs_view_campus', { p_campus: id || null });
  if (error) { alert('The campus could not be changed.'); return; }
  window.location.reload();   // every screen reloads with the new limit
}

async function campusCall(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) { alert(error.code === 'P0001' ? error.message : 'That could not be saved.'); return null; }
  return data ?? true;
}

async function openCampusManager() {
  // The lists below need the whole school.
  if (campusInfo.viewing) { alert('Choose "All campuses" first.'); return; }
  await initCampuses();
  const school = currentUserData.school_id;
  const [{ data: staff }, { data: students }] = await Promise.all([
    sb.from('users').select('id, full_name, email, role, campus_id').eq('school_id', school)
      .in('role', ['admin', 'teacher', 'accountant', 'admission_officer']).order('full_name'),
    sb.from('students').select('class').eq('school_id', school)
  ]);
  const classes = [...new Set((students || []).map(s => s.class).filter(Boolean))].sort();
  document.getElementById('campusList').innerHTML = campusInfo.campuses.map(c => `
    <div class="campus-row"><input value="${campusEsc(c.name)}" maxlength="80" aria-label="Campus name" onchange="renameCampus('${campusEsc(c.id)}', this.value)">
    <button type="button" class="dh-btn" onclick="removeCampus('${campusEsc(c.id)}')">Delete</button></div>`).join('');
  document.getElementById('campusMoveTo').innerHTML = campusOptions('', 'Choose campus');
  document.getElementById('campusMoveClass').innerHTML =
    `<option value="">Students without a campus (${campusInfo.unassigned || 0})</option>` +
    classes.map(c => `<option value="${campusEsc(c)}">All of ${campusEsc(c)}</option>`).join('');
  document.getElementById('campusStaff').innerHTML = (staff || [])
    .filter(u => u.email !== currentUserData.email)
    .map(u => `<div class="campus-row"><span>${campusEsc(u.full_name || u.email)} <small>${campusEsc(u.role.replace('_', ' '))}</small></span>
      <select aria-label="Campus" onchange="assignStaffCampus('${campusEsc(u.id)}', this)">${campusOptions(u.campus_id, 'All campuses')}</select></div>`).join('')
    || '<div class="empty-state">No other staff yet.</div>';
  document.getElementById('campusModal').style.display = 'flex';
}

function closeCampusManager() { document.getElementById('campusModal').style.display = 'none'; }

async function addCampus() {
  const input = document.getElementById('campusNewName');
  if (!input.value.trim() || !await campusCall('crs_save_campus', { p_id: null, p_name: input.value })) return;
  logAudit('Campus Added', input.value.trim());
  input.value = '';
  await openCampusManager();
}

async function renameCampus(id, name) {
  if (await campusCall('crs_save_campus', { p_id: id, p_name: name })) logAudit('Campus Renamed', name);
  await openCampusManager();
}

async function removeCampus(id) {
  if (!confirm('Delete this campus?')) return;
  if (await campusCall('crs_delete_campus', { p_id: id })) logAudit('Campus Deleted', id);
  await openCampusManager();
}

async function moveStudentsToCampus() {
  const campus = document.getElementById('campusMoveTo').value;
  const cls = document.getElementById('campusMoveClass').value;
  if (!campus) { alert('Choose a campus.'); return; }
  if (!confirm('Move these students to the chosen campus?')) return;
  const count = await campusCall('crs_move_students', { p_campus: campus, p_class: cls || null, p_student: null });
  if (count === null) return;
  logAudit('Students Moved', `${count} students${cls ? ' from ' + cls : ''}`);
  alert(`${count} students moved.`);
  await openCampusManager();
}

async function assignStaffCampus(userId, select) {
  if (await campusCall('crs_set_staff_campus', { p_user: userId, p_campus: select.value || null })) {
    logAudit('Staff Campus Changed', userId);
  } else {
    await openCampusManager();
  }
}
