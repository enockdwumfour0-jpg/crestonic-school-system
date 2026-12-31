// QR attendance: phone or computer camera, and scanners that type like a keyboard.
// The card holds only the student's ID. The database decides who may record it.
const QR_PREFIX = 'CRS-STUDENT:';
let qrInfo = null;              // { enabled, late_after }
let qrStream = null;
const qrSeen = new Map();       // code -> time, so a card held up is read once
let qrQueue = Promise.resolve();

const qrEsc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function loadQrInfo() {
  const { data, error } = await sb.rpc('crs_qr_attendance_info');
  qrInfo = error ? null : data;
  const tab = document.getElementById('atttab-scan');
  if (tab) tab.style.display = qrInfo?.enabled ? '' : 'none';
  return qrInfo;
}

function initQrScanTab() {
  const isAdmin = currentUserData?.role === 'admin';
  document.getElementById('qrLateRow').style.display = isAdmin ? 'flex' : 'none';
  document.getElementById('qrLateAfter').value = qrInfo?.late_after || '';
  setTimeout(() => document.getElementById('qrScanInput').focus(), 50);
}

async function saveQrLateAfter() {
  const value = document.getElementById('qrLateAfter').value || null;
  const { error } = await sb.rpc('crs_set_late_after', { p_time: value });
  if (error) { alert('The time could not be saved.'); return; }
  qrInfo.late_after = value;
  logAudit('Attendance Setting Changed', value ? 'Late after ' + value : 'Late marking off');
}

function onQrScannerKey(e) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const code = e.target.value;
  e.target.value = '';
  handleQrCode(code);
}

function handleQrCode(raw) {
  const code = String(raw || '').trim();
  if (!code) return;
  if (Date.now() - (qrSeen.get(code) || 0) < 5000) return;
  qrSeen.set(code, Date.now());
  const id = code.toUpperCase().startsWith(QR_PREFIX) ? code.slice(QR_PREFIX.length).toLowerCase() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    showQrResult({ error: 'That is not a student attendance card.' });
    return;
  }
  if (!subscriptionWriteGuard()) return;
  // One at a time, so results appear in the order cards were scanned.
  qrQueue = qrQueue.then(async () => {
    const { data, error } = await sb.rpc('crs_scan_attendance', { p_student_id: id });
    if (error) qrSeen.delete(code);
    showQrResult(error ? { error: error.code === 'P0001' ? error.message : 'Not saved. Check the connection and scan again.' } : data);
  }).catch(() => { qrSeen.delete(code); showQrResult({ error: 'Not saved. Check the connection and scan again.' }); });
}

function showQrResult(r) {
  const list = document.getElementById('qrResults');
  list.querySelector('.empty-state')?.remove();
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--white);';
  if (r.error) {
    row.style.borderColor = '#ef4444';
    row.innerHTML = `<div style="font-size:14px;font-weight:700;color:#ef4444;">${qrEsc(r.error)}</div>`;
  } else {
    const time = r.arrived_at ? new Date(r.arrived_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
    const label = r.repeat ? `Already recorded ${time}` : `${r.status.charAt(0).toUpperCase() + r.status.slice(1)} ${time}`;
    const color = r.repeat ? 'var(--text-muted)' : r.status === 'late' ? '#b45309' : '#047857';
    row.innerHTML = `${r.photo_url ? `<img src="${qrEsc(r.photo_url)}" alt="" style="width:44px;height:52px;border-radius:6px;object-fit:cover;">` : ''}
      <div style="flex:1;min-width:0;"><div style="font-size:14px;font-weight:700;color:var(--text-main);">${qrEsc(r.name)}</div>
      <div style="font-size:12px;color:var(--text-muted);">${qrEsc(r.class)}</div></div>
      <div style="font-size:13px;font-weight:700;color:${color};">${qrEsc(label)}</div>`;
  }
  list.prepend(row);
  while (list.children.length > 30) list.lastElementChild.remove();
}

async function toggleQrCamera() {
  if (qrStream) { stopQrCamera(); return; }
  const video = document.getElementById('qrVideo');
  try {
    qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = qrStream;
    video.style.display = 'block';
    await video.play();
  } catch (e) {
    stopQrCamera();
    alert('The camera could not be opened. Allow camera access for this site, or use a scanner.');
    return;
  }
  document.getElementById('qrCameraBtn').textContent = 'Stop camera';
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const stream = qrStream;
  const read = () => {
    if (qrStream !== stream) return;
    // Leaving the screen turns the camera off.
    if (!video.offsetParent) { stopQrCamera(); return; }
    if (video.videoWidth) {
      const scale = Math.min(1, 640 / video.videoWidth);
      canvas.width = video.videoWidth * scale;
      canvas.height = video.videoHeight * scale;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const found = jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      if (found) handleQrCode(found.data);
    }
    setTimeout(read, 200);
  };
  read();
}

function stopQrCamera() {
  qrStream?.getTracks().forEach(t => t.stop());
  qrStream = null;
  document.getElementById('qrVideo').style.display = 'none';
  document.getElementById('qrCameraBtn').textContent = 'Use camera';
}

// A sheet of small cards for a whole class, ready to print and cut.
async function printClassQrCards() {
  const cls = document.getElementById('qrCardClass').value;
  if (!cls) { alert('Choose a class first.'); return; }
  if (!teacherCanAccessClass(cls)) { alert('You are not assigned to ' + cls + '.'); return; }
  const w = window.open('', '_blank');   // before any await, or it is blocked as a pop-up
  if (!w) { alert('Please allow pop-ups for this site to print cards.'); return; }
  const { data: students } = await sb.from('students').select('id, full_name, admission_no, status')
    .eq('school_id', currentUserData.school_id).eq('class', cls).order('full_name');
  const active = (students || []).filter(s => (s.status || 'active') === 'active');
  if (!active.length) { w.close(); alert('No active students in ' + cls + '.'); return; }
  const school = previewSchoolName(currentBranding || {});
  const cards = await Promise.all(active.map(async s => `<div class="c">
    <img src="${await generateQRDataUrl(QR_PREFIX + s.id)}" alt="">
    <b>${qrEsc(s.full_name)}</b><span>${qrEsc(cls)}${s.admission_no ? ' · ' + qrEsc(s.admission_no) : ''}</span><span>${qrEsc(school)}</span></div>`));
  w.document.write(`<!DOCTYPE html><title>${qrEsc(cls)} attendance cards</title><style>
    body{font-family:Arial,sans-serif;margin:0;display:grid;grid-template-columns:repeat(3,1fr);gap:6mm;padding:8mm;}
    .c{border:1px dashed #999;border-radius:8px;padding:4mm;text-align:center;break-inside:avoid;display:flex;flex-direction:column;gap:2px;}
    img{width:36mm;height:36mm;margin:0 auto;} b{font-size:11pt;} span{font-size:8pt;color:#444;}
  </style>${cards.join('')}`);
  w.document.close();
  await Promise.all([...w.document.images].map(i => i.decode().catch(() => {})));
  w.focus(); w.print();
}
