// Word tables and typed (not scanned) PDFs become a sheet, so both imports treat every file the same way.
async function crsReadFile(f, opts) {
  const buf = await f.arrayBuffer(), ext = f.name.split('.').pop().toLowerCase();
  if (f.type.startsWith('image/')) return crsReadScan([await createImageBitmap(f)], opts.kind);
  if (ext !== 'docx' && ext !== 'pdf') return XLSX.read(buf, opts);
  let sheet;
  if (ext === 'docx') {
    if (!window.mammoth) await new Promise((ok, no) => document.head.appendChild(Object.assign(document.createElement('script'),
      { src:'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js', onload:ok, onerror:no })));
    const { value } = await mammoth.convertToHtml({ arrayBuffer:buf });
    const table = new DOMParser().parseFromString(value, 'text/html').querySelector('table');
    if (!table) throw new Error('Put the records in a table in the Word file.');
    sheet = XLSX.utils.table_to_sheet(table, { raw:true });
  } else {
    const base = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
    const pdfjs = await import(base + 'pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
    const pdf = await pdfjs.getDocument({ data:buf.slice(0) }).promise, out = [];
    let cols;
    for (let n = 1; n <= pdf.numPages; n++) {
      const lines = [];
      for (const t of (await (await pdf.getPage(n)).getTextContent()).items) {
        if (!t.str.trim()) continue;
        const x = t.transform[4], y = t.transform[5];
        let line = lines.find(l => Math.abs(l.y - y) < 3);
        if (!line) lines.push(line = { y, items:[] });
        line.items.push({ x, s:t.str.trim() });
      }
      for (const l of lines.sort((a, b) => b.y - a.y)) {
        l.items.sort((a, b) => a.x - b.x);
        const isHead = l.items.length > 1 && l.items.some(i => /^(name|(full|student|pupil) ?name|admission|adm\.? ?no)/i.test(i.s));
        if (isHead) { if (!cols) { cols = l.items.map(i => i.x); out.push(l.items.map(i => i.s)); } continue; }
        if (!cols) continue;
        const row = cols.map(() => '');
        for (const i of l.items) {
          let c = 0;
          cols.forEach((x, k) => { if (i.x >= x - 15) c = k; });
          row[c] = (row[c] + ' ' + i.s).trim();
        }
        if (row.filter(Boolean).length > 1) out.push(row);
      }
    }
    if (out.length < 2) {
      if (pdf.numPages > 10) throw new Error('Upload at most 10 scanned pages at a time.');
      const pages = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n), viewport = page.getViewport({ scale:2 });
        const canvas = Object.assign(document.createElement('canvas'), { width:viewport.width, height:viewport.height });
        await page.render({ canvasContext:canvas.getContext('2d'), viewport }).promise;
        pages.push(canvas);
      }
      return crsReadScan(pages, opts.kind);
    }
    sheet = XLSX.utils.aoa_to_sheet(out);
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Sheet1');
  return wb;
}

// Student import inside the AI Assistant drawer. Files are read in the browser; nothing goes to the AI provider.
(() => {
  const F = { full_name:/^(full|student|pupil)?_?name/, class:/class|grade|form/, gender:/gender|sex/, admission_no:/admission|adm_?no|index/, dob:/dob|date_of_birth|birth_?date/, parent_name:/(parent|guardian).*name|^(parent|guardian)$/, parent_contact:/contact|phone|tel/ };
  let rows = [], have = [], classes = [];
  const key = v => String(v || '').trim().toLowerCase();
  const box = document.createElement('div');
  box.style.cssText = 'padding:8px 18px;max-height:55vh;overflow:auto;flex-shrink:0;font-size:12px';
  const file = Object.assign(document.createElement('input'), { type:'file', accept:'.xlsx,.xls,.csv,.docx,.pdf,image/*', hidden:true });

  const open = window.openAIAssistant;
  window.openAIAssistant = async function () {
    open.apply(this, arguments);
    box.remove(); box.innerHTML = '';
    if (currentUserData?.role !== 'admin') return;
    const { data: ok } = await sb.rpc('crs_ai_import_allowed');
    if (!ok) return;
    document.getElementById('aiSuggestedPrompts').after(box);
    box.innerHTML = '<button type="button" class="btn">Upload student list (Excel, CSV, Word, PDF or photo)</button><div></div>';
    box.firstChild.onclick = () => file.click();
    box.appendChild(file);
  };

  const isoDate = v => {
    const m = String(v || '').trim().match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    return m ? `${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}` : String(v || '').trim();
  };

  file.onchange = async () => {
    const f = file.files[0]; if (!f) return;
    try {
      const wb = await crsReadFile(f, { kind:'students', cellDates:true, raw: /\.csv$/i.test(f.name) });
      const data = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval:'', raw:false, dateNF:'yyyy-mm-dd' });
      if (!data.length || data.length > 700) return say('The file needs between 1 and 700 rows.');
      const heads = Object.keys(data[0]), map = {};
      for (const [k, re] of Object.entries(F)) map[k] = heads.find(h => re.test(key(h).replace(/\s+/g,'_')) && !Object.values(map).includes(h));
      rows = data.map(d => Object.fromEntries(Object.keys(F).map(k => [k, String(d[map[k]] ?? '').trim()])));
      rows.forEach(r => r.dob = isoDate(r.dob));
      const sid = currentUserData.school_id;
      const [s, c] = await Promise.all([
        sb.from('students').select('full_name,class,admission_no').eq('school_id', sid).limit(1000),
        sb.from('school_classes').select('*').eq('school_id', sid)]);
      if (s.error) return say('Could not check existing students. Try again.');
      have = s.data; classes = (c.data || []).map(x => key(x.name || x.class_name)).filter(Boolean);
      draw();
    } catch (e) { say(e.message || 'Could not read that file.'); }
    file.value = '';
  };

  function problem(r, i) {
    const same = x => (r.admission_no && key(x.admission_no) === key(r.admission_no)) || (key(x.full_name) === key(r.full_name) && key(x.class) === key(r.class));
    if (!r.full_name) return 'Name missing';
    if (!r.class) return 'Class missing';
    if (classes.length && !classes.includes(key(r.class))) return 'Unknown class';
    if (r.dob && !/^\d{4}-\d{2}-\d{2}$/.test(r.dob)) return 'Check date of birth';
    if (have.some(same)) return 'Already registered';
    if (rows.slice(0, i).some(same)) return 'Repeated in file';
    return '';
  }

  const say = t => box.querySelector('div').textContent = t;

  function draw() {
    const bad = rows.map(problem), good = rows.filter((r, i) => !bad[i]);
    const cell = (i, k) => `<td><input class="modal-input" style="min-width:90px" data-i="${i}" data-k="${k}" aria-label="${k}" value="${escapeHtml(rows[i][k]).replace(/"/g,'&quot;')}"></td>`;
    const out = box.querySelector('div');
    out.innerHTML = `<p>${good.length} ready, ${rows.length - good.length} need attention (these will not be saved).</p>
      <table><tr>${['Name','Class','Gender','Admission no.','Date of birth','Parent','Parent phone','Issue'].map(h=>`<th>${h}</th>`).join('')}</tr>${rows.map((r, i) =>
      `<tr>${Object.keys(F).map(k=>cell(i,k)).join('')}<td>${bad[i]}</td></tr>`).join('')}</table>
      <button type="button" class="btn" ${good.length ? '' : 'disabled'}>Approve and save ${good.length}</button>`;
    out.querySelectorAll('input').forEach(el => el.onchange = () => { rows[el.dataset.i][el.dataset.k] = el.value.trim(); draw(); });
    out.querySelector('button').onclick = async e => {
      e.target.disabled = true;
      const { data, error } = await sb.rpc('crs_ai_import_students', { p_rows: good });
      if (error) { e.target.disabled = false; return alert(error.message); }
      say(`Saved ${data} students.`);
    };
  }
})();

// Results import. Columns: Admission No or Name (with Class), Subject, Score.
(() => {
  const box = document.createElement('div');
  box.style.cssText = 'padding:8px 18px;max-height:55vh;overflow:auto;flex-shrink:0;font-size:12px';
  const file = Object.assign(document.createElement('input'), { type:'file', accept:'.xlsx,.xls,.csv,.docx,.pdf,image/*', hidden:true });
  const key = v => String(v ?? '').trim().toLowerCase();
  const esc = v => escapeHtml(String(v)).replace(/"/g, '&quot;');
  const say = t => box.querySelector('div').textContent = t;

  const open = window.openAIAssistant;
  window.openAIAssistant = async function () {
    open.apply(this, arguments);
    box.remove();
    if (!['admin','teacher'].includes(currentUserData?.role)) return;
    const { data: ok } = await sb.rpc('crs_ai_import_allowed');
    if (!ok) return;
    const terms = document.getElementById('rTerm')?.innerHTML || '';
    box.innerHTML = `<select class="modal-input" aria-label="Term">${terms}</select>
      <input class="modal-input" aria-label="Academic year" value="${esc(getCurrentAcademicYear())}">
      <button type="button" class="btn">Upload results (Excel, CSV, Word, PDF or photo)</button><div></div>`;
    box.querySelector('button').onclick = () => box.querySelector('select').value ? file.click() : say('Choose a term first.');
    box.appendChild(file);
    document.getElementById('aiSuggestedPrompts').after(box);
  };

  file.onchange = async () => {
    const f = file.files[0]; if (!f) return;
    try {
      const wb = await crsReadFile(f, { kind:'results', raw: /\.csv$/i.test(f.name) });
      const data = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval:'' });
      if (!data.length || data.length > 1500) return say('The file needs between 1 and 1500 rows.');
      const heads = Object.keys(data[0]);
      const col = re => heads.find(h => re.test(key(h)));
      const c = { adm: col(/admission|index/), name: col(/name|^student$|^pupil$/), cls: col(/class|form/), subject: col(/subject/), score: col(/score|mark|total/) };
      if (!c.subject || !c.score || !(c.adm || c.name)) return say('The file needs Subject, Score, and Admission No or Name columns.');
      const { data: students, error } = await sb.from('students').select('id,full_name,class,admission_no')
        .eq('school_id', currentUserData.school_id).limit(1000);
      if (error) return say('Could not load students. Try again.');
      const seen = new Set();
      const rows = data.map(d => {
        const adm = key(d[c.adm]), name = key(d[c.name]), cls = key(d[c.cls]);
        const hits = students.filter(s => adm ? key(s.admission_no) === adm : key(s.full_name) === name && (!cls || key(s.class) === cls));
        const s = hits.length === 1 ? hits[0] : null;
        const subject = String(d[c.subject]).trim(), score = String(d[c.score]).trim() === '' ? NaN : Number(d[c.score]);
        let issue = !s ? (hits.length ? 'Several students match' : 'Student not found')
          : !subject ? 'Subject missing'
          : !(Number.isInteger(score) && score >= 0 && score <= 100) ? 'Score must be a whole number, 0–100' : '';
        if (!issue) { const k = s.id + key(subject); if (seen.has(k)) issue = 'Repeated in file'; seen.add(k); }
        const stage = s && getStageKeyForClass(s.class);
        return { issue, shown: [s?.full_name || d[c.name] || d[c.adm], s?.class || d[c.cls], subject, d[c.score], issue ? '' : calcGrade(score, stage)],
          save: issue ? null : { student_id: s.id, subject, score, grade: calcGrade(score, stage), remark: calcRemark(score, stage) } };
      });
      const good = rows.filter(r => r.save).map(r => r.save);
      const out = box.querySelector('div');
      out.innerHTML = `<p>${good.length} ready, ${rows.length - good.length} need fixing in your file.</p>
        <table><tr>${['Student','Class','Subject','Score','Grade','Issue'].map(h => `<th>${h}</th>`).join('')}</tr>
        ${rows.map(r => `<tr>${[...r.shown, r.issue].map(v => `<td>${esc(v ?? '')}</td>`).join('')}</tr>`).join('')}</table>
        <button type="button" class="btn" ${good.length ? '' : 'disabled'}>Approve and save ${good.length} as drafts</button>`;
      out.querySelector('button').onclick = async e => {
        e.target.disabled = true;
        const { data: n, error: err } = await sb.rpc('crs_ai_import_results', { p_rows: good,
          p_term: box.querySelector('select').value, p_year: box.querySelector('input').value.trim() });
        if (err) { e.target.disabled = false; return alert(err.message); }
        say(`Saved ${n.saved} drafts. ${n.skipped} already existed. ${n.refused} not allowed or locked.`);
      };
    } catch (e) { say(e.message || 'Could not read that file.'); }
    finally { file.value = ''; }
  };
})();

// Photos and scans are the only files sent to an AI model, and only after the user agrees.
async function crsReadScan(sources, kind) {
  if (!confirm('This will send the image to an outside AI service to be read. Continue?')) throw new Error('Upload cancelled.');
  const rows = [];
  for (const src of sources) {
    const scale = Math.min(1, 1800 / Math.max(src.width, src.height));
    const c = Object.assign(document.createElement('canvas'), { width:Math.round(src.width * scale), height:Math.round(src.height * scale) });
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(src, 0, 0, c.width, c.height);
    const { data, error } = await sb.functions.invoke('ai-extract', { body:{ kind, image:c.toDataURL('image/jpeg', 0.85) } });
    if (error) throw new Error((await error.context?.json?.().catch(() => null))?.error || 'Could not read that page.');
    rows.push(...data.rows);
  }
  if (!rows.length) throw new Error('No records found in the image.');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Sheet1');
  return wb;
}

// Plain-language attendance: "mark Basic 4 present today except Ama Mensah, Kofi Boateng". Nothing saves until confirmed.
(() => {
  const box = document.createElement('div');
  box.style.cssText = 'padding:8px 18px;max-height:40vh;overflow:auto;flex-shrink:0;font-size:12px';
  const key = v => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const esc = v => escapeHtml(String(v));
  const send = window.sendAIChatMessage;

  window.sendAIChatMessage = async function () {
    const input = document.getElementById('aiChatInput');
    const m = input.value.trim().match(/^mark (.+?) (?:as )?(present|absent|late)(?: (today|yesterday|\d{4}-\d{2}-\d{2}))?(?: except (.+?))?[.!]?$/i);
    if (!m || !['admin','teacher'].includes(currentUserData?.role)) return send.apply(this, arguments);
    const { data: ok } = await sb.rpc('crs_ai_import_allowed');
    if (!ok) return send.apply(this, arguments);
    document.getElementById('aiSuggestedPrompts').after(box);
    input.value = '';
    const [, who, st, day, except] = m, status = key(st);
    const date = /^\d/.test(day || '') ? day : new Date(Date.now() - (key(day) === 'yesterday' ? 864e5 : 0)).toISOString().slice(0, 10);
    const { data: all, error } = await sb.from('students').select('id,full_name,class,status').eq('school_id', currentUserData.school_id).limit(1000);
    if (error) return box.textContent = 'Could not load students. Try again.';
    const active = all.filter(s => (s.status || 'active') === 'active');
    let list = active.filter(s => key(s.class) === key(who));
    if (!list.length) list = active.filter(s => key(s.full_name) === key(who));
    if (!list.length) return box.textContent = `No class or student called "${who}".`;
    const names = (except || '').split(/,| and /i).map(key).filter(Boolean);
    const unknown = names.filter(n => list.filter(s => key(s.full_name) === n).length !== 1);
    if (unknown.length) return box.textContent = `Check these names (use full names): ${unknown.join(', ')}`;
    const rows = list.map(s => ({ student_id: s.id, name: s.full_name,
      status: names.includes(key(s.full_name)) ? (status === 'present' ? 'absent' : 'present') : status }));
    box.innerHTML = `<p>Attendance for ${esc(date)}: ${rows.length} students. This replaces any already saved for them on that date.</p>
      <table>${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.status}</td></tr>`).join('')}</table>
      <button type="button" class="btn">Confirm and save</button> <button type="button" class="btn">Cancel</button>`;
    const [yes, no] = box.querySelectorAll('button');
    no.onclick = () => box.remove();
    yes.onclick = async () => {
      yes.disabled = true;
      const { data, error: err } = await sb.rpc('crs_ai_mark_attendance', { p_rows: rows, p_date: date });
      box.textContent = err ? err.message : `Saved attendance for ${data} students.`;
    };
  };
})();
