// ══════════════════════════════════════════════════
// PRINTED DOCUMENTS
// One letterhead, table style and signature block for everything that is
// printed or saved as PDF. Loaded after the main script in index.html.
// ══════════════════════════════════════════════════

const pdEsc = v => escapeHtml(v);
const pdText = v => (v === null || v === undefined || v === '') ? '--' : pdEsc(v);
const pdMoney = v => '₵' + (parseFloat(v) || 0).toLocaleString('en-GH', { maximumFractionDigits: 2 });
const pdDate = v => v ? new Date(v).toLocaleDateString('en-GB') : '--';
const pdLongDate = v => new Date(v || Date.now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const pdColor = (v, fallback) => /^#[0-9a-f]{3,8}$/i.test(v || '') ? v : fallback;
const pdSum = list => list.reduce((s, f) => s + (parseFloat(f.amount) || 0), 0);
const pdFeeStatus = f => f.paid === true ? 'Paid' : f.paid === 'partial' ? 'Partial' : 'Unpaid';

// Every rule is scoped to .pd so the same markup can be captured for PDF
// inside the app without touching the app's own styles.
function pdStyles() {
  const b = currentBranding || {};
  const accent = pdColor(b.primary_color, '#f97316');
  const ink = pdColor(b.secondary_color, '#0f1f3d');
  return `
  .pd{font-family:Arial,Helvetica,sans-serif;color:#1c2333;font-size:12px;line-height:1.45;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  .pd *{margin:0;padding:0;box-sizing:border-box;}
  .pd .pd-head{display:flex;align-items:center;gap:14px;padding-bottom:10px;border-bottom:2px solid ${ink};}
  .pd .pd-logo{width:60px;height:60px;object-fit:contain;flex-shrink:0;}
  .pd .pd-school{font-size:20px;font-weight:700;color:${ink};line-height:1.2;}
  .pd .pd-motto{font-size:11px;font-style:italic;color:#4b5468;}
  .pd .pd-contact{font-size:10px;color:#6b7280;margin-top:2px;}
  .pd .pd-title{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin:10px 0 14px;padding-bottom:6px;border-bottom:1px solid #d6dae2;}
  .pd .pd-title h1{font-size:14px;letter-spacing:1px;text-transform:uppercase;color:${accent};}
  .pd .pd-title span{font-size:11px;color:#4b5468;text-align:right;}
  .pd h2{font-size:11px;letter-spacing:.6px;text-transform:uppercase;color:${ink};margin:16px 0 6px;break-after:avoid;}
  .pd table{width:100%;border-collapse:collapse;}
  .pd th,.pd td{border:1px solid #c9ced8;padding:5px 8px;text-align:left;vertical-align:top;}
  .pd th{background:#eef0f4;font-size:10px;letter-spacing:.4px;text-transform:uppercase;color:${ink};}
  .pd thead{display:table-header-group;}
  .pd tr{break-inside:avoid;}
  .pd .c{text-align:center;}
  .pd .r{text-align:right;}
  .pd .b{font-weight:700;}
  .pd .total td{background:#f6f7f9;font-weight:700;}
  .pd .info{display:grid;grid-template-columns:repeat(var(--cols,3),1fr);gap:8px 18px;}
  .pd .info small{display:block;font-size:9px;letter-spacing:.5px;text-transform:uppercase;color:#6b7280;}
  .pd .info strong{font-size:12px;word-break:break-word;}
  .pd .kv td:first-child{color:#4b5468;width:42%;}
  .pd .note{font-size:11px;color:#4b5468;margin:0 0 8px;}
  .pd .box{border:1px solid #c9ced8;padding:8px 10px;break-inside:avoid;}
  .pd .two{display:grid;grid-template-columns:1fr 1fr;gap:14px;align-items:start;}
  .pd .signs{display:flex;align-items:flex-end;gap:28px;margin-top:30px;break-inside:avoid;}
  .pd .sign{flex:1;text-align:center;font-size:10px;color:#4b5468;}
  .pd .sign img{height:32px;max-width:130px;object-fit:contain;}
  .pd .sign div{border-top:1px solid #1c2333;padding-top:4px;margin-top:2px;}
  .pd .stamp{width:64px;height:64px;object-fit:contain;}
  .pd .foot{margin-top:18px;padding-top:6px;border-top:1px solid #d6dae2;font-size:9px;color:#6b7280;display:flex;justify-content:space-between;gap:12px;}`;
}

function pdHeader(title, subtitle) {
  const b = currentBranding || BRANDING_DEFAULTS;
  const contact = [b.address, b.phone, b.email, b.website].filter(Boolean).map(pdEsc).join(' &middot; ');
  return `
  <div class="pd-head">
    ${b.logo_url ? `<img class="pd-logo" src="${pdEsc(b.logo_url)}" alt="" />` : ''}
    <div>
      <div class="pd-school">${pdEsc(previewSchoolName(b))}</div>
      ${b.motto ? `<div class="pd-motto">${pdEsc(b.motto)}</div>` : ''}
      ${contact ? `<div class="pd-contact">${contact}</div>` : ''}
    </div>
  </div>
  <div class="pd-title"><h1>${pdEsc(title)}</h1><span>${pdEsc(subtitle || '')}</span></div>`;
}

// A label containing "Head" carries the head's signature, "Assistant" the
// assistant's. Other lines (class teacher, date) are left to sign by hand.
function pdSignatures(labels) {
  const b = currentBranding || {};
  return `
  <div class="signs">
    ${labels.map(label => {
      const url = /assistant/i.test(label) ? b.assistant_signature_url : /head/i.test(label) ? b.signature_url : null;
      return `<div class="sign">${url ? `<img src="${pdEsc(url)}" alt="" />` : ''}<div>${pdEsc(label)}</div></div>`;
    }).join('')}
    ${b.stamp_url ? `<img class="stamp" src="${pdEsc(b.stamp_url)}" alt="" />` : ''}
  </div>`;
}

function pdFooter() {
  return `<div class="foot"><span>${pdEsc(previewSchoolName(currentBranding || {}))}</span><span>Printed ${pdLongDate()}</span></div>`;
}

function pdTable(columns, rows, footer) {
  // columns: [label, class]; rows: arrays of already-escaped cell HTML
  const cell = (tag, i, html) => `<${tag}${columns[i]?.[1] ? ` class="${columns[i][1]}"` : ''}>${html}</${tag}>`;
  return `<table>
    <thead><tr>${columns.map((c, i) => cell('th', i, pdEsc(c[0]))).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map((v, i) => cell('td', i, v)).join('')}</tr>`).join('')}
    ${footer ? `<tr class="total">${footer.map((v, i) => cell('td', i, v)).join('')}</tr>` : ''}</tbody>
  </table>`;
}

function pdPage(title, body, opts = {}) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${pdEsc(title)}</title>
  <style>${pdStyles()}
    body{margin:0;}
    .pd-sheet{max-width:${opts.landscape ? '277mm' : '190mm'};margin:0 auto;padding:16px;}
    @page{size:A4 ${opts.landscape ? 'landscape' : 'portrait'};margin:12mm;}
    @media print{.pd-sheet{max-width:none;padding:0;}}
  </style></head><body><div class="pd pd-sheet">${body}</div></body></html>`;
}

// Call before any await, or the browser blocks the window as a pop-up.
function pdOpenWindow() {
  const w = window.open('', '_blank');
  if (!w) { alert('Please allow pop-ups for this site to print.'); return null; }
  w.document.write('<p style="font-family:Arial;padding:24px;">Preparing document...</p>');
  return w;
}

// Prints only once logos, signatures and photos have loaded.
async function pdPrint(html, win) {
  const w = win || pdOpenWindow();
  if (!w) return;
  w.document.open(); w.document.write(html); w.document.close();
  const loaded = img => img.complete ? Promise.resolve() : new Promise(done => { img.onload = img.onerror = done; });
  const ready = signStudentPhotos(w.document).then(() => Promise.all([...w.document.images].map(loaded)));
  await Promise.race([ready, new Promise(done => setTimeout(done, 6000))]).catch(() => {});
  w.focus(); w.print();
}

function pdRanked(list, scoreOf) {
  // Equal scores share a position (1, 1, 2), matching the report card.
  let position = 0, previous = null;
  return [...list].sort((a, b) => scoreOf(b) - scoreOf(a)).map(item => {
    if (scoreOf(item) !== previous) { position++; previous = scoreOf(item); }
    return { ...item, _rank: position };
  });
}

// ══════════════════════════════════════════════════
// REPORT CARD
// ══════════════════════════════════════════════════
async function printReportCard() {
  if (!currentProfileStudent) return;
  if (currentUserData?.role === 'teacher' && !hasPermission('print_report_cards')) {
    alert('You do not have permission to print report cards. Contact your administrator.');
    return;
  }
  const s = currentProfileStudent;
  const selectedTerm = document.getElementById('reportCardTerm')?.value || '';
  const results = selectedTerm
    ? currentProfileResults.filter(r => r.term === selectedTerm)
    : currentProfileResults;
  if (!results.length) {
    alert('No results found' + (selectedTerm ? ' for ' + selectedTerm : '') + '. Please add results first.');
    return;
  }

  const attendance = currentProfileAttendance;
  const fees = currentProfileFees;
  const w = pdOpenWindow();
  if (!w) return;
  logReportGeneration('report_card');

  // Positions are worked out by the database so they are complete for parents
  // too. The saved values are only a fallback if that call fails.
  const { data: ranks, error: rankError } = await sb.rpc('report_positions', { p_student_id: s.id });
  if (rankError) console.warn('report_positions:', rankError.message);
  const rankById = Object.fromEntries((ranks || []).map(r => [r.result_id, r]));

  // Older entries have no academic year; group them with that term's latest year.
  const latestYear = {};
  results.forEach(r => { if (r.academic_year && r.academic_year > (latestYear[r.term] || '')) latestYear[r.term] = r.academic_year; });
  const periods = {};
  results.forEach(r => {
    const year = r.academic_year || latestYear[r.term] || '';
    (periods[year + '|' + (r.term || '')] = periods[year + '|' + (r.term || '')] || { year, term: r.term, rows: [] }).rows.push(r);
  });
  const periodList = Object.keys(periods).sort().map(k => periods[k]);
  const latest = periodList[periodList.length - 1];
  const singleTerm = selectedTerm || (periodList.length === 1 ? periodList[0].term : '');

  const html = reportCardPage({ s, selectedTerm, periodList, latest, singleTerm, rankById, attendance, fees,
    comment: getComment(s.id, singleTerm) || {} });
  await pdPrint(html, w);
}

// Builds the printed page from the card's data, in the school's chosen design.
function reportCardPage(m) {
  const { s, selectedTerm, periodList, latest, rankById, attendance, fees } = m;
  const stageKey = getStageKeyForClass(s.class);
  const components = (schoolAssessmentConfig || []).length > 1 ? schoolAssessmentConfig : [];

  const periodHtml = periodList.map(p => {
    const scores = p.rows.map(r => parseFloat(r.score)).filter(v => !isNaN(v));
    const total = scores.reduce((a, b) => a + b, 0);
    const average = scores.length ? Math.round(total / scores.length * 10) / 10 : null;
    const classPosition = rankById[p.rows[0].id]?.class_position || (allPositions || {})[s.id + '|' + p.term];
    p.average = average;
    p.classPosition = classPosition;

    const columns = [['Subject', ''], ...components.map(c => [`${c.name} (${c.weight}%)`, 'c']),
      ['Score', 'c'], ['Grade', 'c'], ['Position', 'c'], ['Remark', '']];
    const rows = p.rows.map(r => {
      const parts = Object.fromEntries((r.component_scores || '').split('|').filter(Boolean).map(x => x.split(':')));
      const position = rankById[r.id]?.subject_position || r.subject_position;
      return [
        `<span class="b">${pdText(r.subject)}</span>`,
        ...components.map(c => pdText(parts[c.name])),
        `<span class="b">${pdText(r.score)}</span>`,
        pdText(r.grade || calcGrade(parseFloat(r.score) || 0, stageKey)),
        position ? ordinal(position) : '--',
        pdText(r.remark || calcRemark(parseFloat(r.score) || 0, stageKey))
      ];
    });
    const footer = ['Total / Average', ...components.map(() => ''),
      `${+total.toFixed(1)} / ${average ?? '--'}`,
      average !== null ? pdText(calcGrade(average, stageKey)) : '--',
      classPosition ? ordinal(classPosition) : '--',
      average !== null ? pdText(calcRemark(average, stageKey)) : '--'];
    return `<h2>${pdText([p.term, p.year].filter(Boolean).join(' · ') || 'Results')}</h2>${pdTable(columns, rows, footer)}`;
  }).join('');

  const count = status => attendance.filter(a => a.status === status).length;
  const rate = attendance.length ? Math.round(count('present') / attendance.length * 100) + '%' : '--';
  const paid = pdSum(fees.filter(f => f.paid === true));
  const owed = pdSum(fees.filter(f => f.paid !== true && f.paid !== 'partial'));
  const comment = m.comment || {};
  const grades = [...getActiveGrades(stageKey)].sort((a, b) => b.min_score - a.min_score);
  const info = (label, value) => `<div><small>${label}</small><strong>${pdText(value)}</strong></div>`;
  const kv = rows => `<table class="kv"><tbody>${rows.map(r => `<tr><td>${r[0]}</td><td class="r">${r[1]}</td></tr>`).join('')}</tbody></table>`;

  const design = m.design || currentBranding?.report_card_design || 'classic';
  const subtitle = [selectedTerm || 'All Terms', latest.year].filter(Boolean).join(' · ');
  const header = design === 'modern' ? rcModernHeader('Terminal Report', subtitle)
    : design === 'traditional' ? rcTraditionalHeader('Terminal Report', subtitle)
    : pdHeader('Terminal Report', subtitle);
  const body = `<div class="rc rc-${pdEsc(design)}">
    <style>${rcStyles()}</style>
    ${header}
    <div class="box" style="display:flex;gap:14px;align-items:center;">
      ${s.photo_url ? `<img src="${pdEsc(s.photo_url)}" alt="" style="width:70px;height:82px;object-fit:cover;flex-shrink:0;" />` : ''}
      <div class="info" style="flex:1;">
        ${info('Name', s.full_name)}${info('Class', s.class)}${info('Admission No.', s.admission_no)}
        ${info('Gender', s.gender)}${info('Date of Birth', s.dob ? pdDate(s.dob) : '')}${info('Attendance', rate)}
        ${info('Subjects', latest.rows.length)}${info('Average', latest.average)}${info('Class Position', latest.classPosition ? ordinal(latest.classPosition) : '')}
      </div>
    </div>
    ${periodHtml}
    <div class="two">
      <div><h2>Attendance</h2>${kv([['Present', count('present')], ['Absent', count('absent')], ['Late', count('late')], ['Days recorded', attendance.length]])}</div>
      <div><h2>Fee Account</h2>${kv([['Total paid', pdMoney(paid)], ['Balance owed', `<span class="b">${pdMoney(owed)}</span>`]])}</div>
    </div>
    <h2>Class Teacher's Comment</h2><div class="box" style="min-height:42px;">${pdEsc(comment.teacher_comment || '')}</div>
    <h2>Head Teacher's Comment</h2><div class="box" style="min-height:42px;">${pdEsc(comment.head_comment || '')}</div>
    <p class="note" style="margin-top:10px;"><strong>Grading:</strong> ${grades.map(g => `${pdEsc(g.grade)} ${g.min_score}–${g.max_score} (${pdEsc(g.remark)})`).join(', ')}</p>
    ${pdSignatures(["Class Teacher's Signature", "Head Teacher's Signature"])}
    ${pdFooter()}</div>`;

  return pdPage(`${s.full_name} - Report Card`, body, { landscape: components.length > 3 });
}

// Sample card shown beside the design choice in School Branding.
function reportCardPreviewHTML(design) {
  const names = ['English Language', 'Mathematics', 'Integrated Science', 'Social Studies', 'ICT', 'Creative Arts'];
  const rows = names.map((subject, i) => ({ id: 'p' + i, subject, score: 88 - i * 6, term: 'Term 1' }));
  const parts = (schoolAssessmentConfig || []).length > 1 ? schoolAssessmentConfig : [];
  rows.forEach(r => { r.component_scores = parts.map(c => c.name + ':' + Math.round(r.score * c.weight / 100)).join('|'); });
  const period = { term: 'Term 1', year: getCurrentAcademicYear(), rows };
  return reportCardPage({
    design,
    s: { full_name: 'Ama Serwaa Boateng', class: 'Class 6', admission_no: 'ADM-2026-014', gender: 'Female' },
    selectedTerm: 'Term 1', periodList: [period], latest: period,
    rankById: Object.fromEntries(rows.map((r, i) => [r.id, { subject_position: i + 1, class_position: 2 }])),
    attendance: [{ status: 'present' }, { status: 'present' }, { status: 'late' }], fees: [],
    comment: { teacher_comment: 'A diligent and attentive pupil.', head_comment: 'Very good work. Keep it up.' }
  });
}

function rcStyles() {
  const b = currentBranding || {};
  const accent = pdColor(b.primary_color, '#f97316');
  const ink = pdColor(b.secondary_color, '#0f1f3d');
  return `
  .pd .rc th,.pd .rc td{padding:3px 8px;}
  .pd .rc h2{margin:10px 0 5px;}
  .pd .rc .info{gap:4px 18px;}
  .pd .rc .signs{margin-top:20px;}
  .pd .rc .foot{margin-top:10px;}
  .pd .rc .box{min-height:0!important;padding:5px 10px;}
  .pd .rc .info small{line-height:1.2;}
  .pd .rc .note{margin-bottom:0;font-size:10px;}
  .pd .rc-head-m{display:flex;align-items:center;gap:14px;background:${ink};color:#fff;padding:16px 18px;border-bottom:7px solid ${accent};border-radius:0 28px 0 28px;margin-bottom:14px;}
  .pd .rc-head-m img{width:62px;height:62px;object-fit:contain;background:#fff;border-radius:50%;padding:4px;}
  .pd .rc-head-m .n{font-size:21px;font-weight:800;text-transform:uppercase;line-height:1.2;}
  .pd .rc-head-m .s{font-size:10px;opacity:.85;}
  .pd .rc-head-m .t{margin-left:auto;text-align:right;font-size:11px;}
  .pd .rc-head-m .t b{display:block;font-size:14px;letter-spacing:1.5px;text-transform:uppercase;background:${accent};padding:3px 10px;border-radius:12px;margin-bottom:4px;}
  .pd .rc-modern h2{background:${ink};color:#fff;padding:4px 10px;border-left:8px solid ${accent};}
  .pd .rc-modern th{background:${accent};color:#fff;border-color:${accent};}
  .pd .rc-modern td{border-color:#dde1ea;}
  .pd .rc-modern tbody tr:nth-child(even) td{background:#f5f6fa;}
  .pd .rc-modern .box{border-radius:8px;border-color:#dde1ea;}
  .pd .rc-traditional{border:3px double #111;padding:8px 14px;line-height:1.3;font-family:'Times New Roman',Times,serif;font-size:12px;color:#000;}
  .pd .rc-head-t{text-align:center;margin-bottom:8px;line-height:1.3;}
  .pd .rc-head-t img{width:52px;height:52px;object-fit:contain;}
  .pd .rc-head-t .n{font-size:24px;font-weight:700;text-transform:uppercase;}
  .pd .rc-head-t .t{display:inline-block;margin-top:4px;border:1.5px solid #000;padding:3px 22px;font-weight:700;letter-spacing:2px;text-transform:uppercase;}
  .pd .rc-traditional th,.pd .rc-traditional td,.pd .rc-traditional .box{border-color:#000;}
  .pd .rc-traditional th{background:#fff;color:#000;}
  .pd .rc-traditional h2{color:#000;text-align:center;border-bottom:1px solid #000;padding-bottom:2px;}
  .pd .rc-traditional .total td{background:#eee;}`;
}

function rcContact(b) {
  return [b.address, b.phone, b.email].filter(Boolean).map(pdEsc).join(' &middot; ');
}

function rcModernHeader(title, subtitle) {
  const b = currentBranding || BRANDING_DEFAULTS;
  return `<div class="rc-head-m">
    ${b.logo_url ? `<img src="${pdEsc(b.logo_url)}" alt="" />` : ''}
    <div><div class="n">${pdEsc(previewSchoolName(b))}</div><div class="s">${pdEsc(b.motto || '')}</div><div class="s">${rcContact(b)}</div></div>
    <div class="t"><b>${pdEsc(title)}</b>${pdEsc(subtitle)}</div>
  </div>`;
}

function rcTraditionalHeader(title, subtitle) {
  const b = currentBranding || BRANDING_DEFAULTS;
  return `<div class="rc-head-t">
    ${b.logo_url ? `<img src="${pdEsc(b.logo_url)}" alt="" />` : ''}
    <div class="n">${pdEsc(previewSchoolName(b))}</div>
    ${b.motto ? `<div><em>${pdEsc(b.motto)}</em></div>` : ''}
    <div>${rcContact(b)}</div>
    <div class="t">${pdEsc(title)}</div><div>${pdEsc(subtitle)}</div>
  </div>`;
}

// ══════════════════════════════════════════════════
// RESULT SHEETS AND RANKINGS
// ══════════════════════════════════════════════════
function printResults() {
  const rows = allResults;
  if (!rows.length) { alert('No results to print.'); return; }
  logReportGeneration('results_print');
  pdPrint(pdPage('Results Report', pdHeader('Results Report', `${rows.length} record(s)`)
    + pdTable([['Student'], ['Class'], ['Subject'], ['Score', 'c'], ['Grade', 'c'], ['Term']],
      rows.map(r => [pdText(r.students?.full_name), pdText(r.students?.class), pdText(r.subject), pdText(r.score), pdText(r.grade), pdText(r.term)]))
    + pdFooter()));
}

// Every student in a class by every subject for one term. Approved results only.
async function generateClassResultSheetReport() {
  const cls = prompt('Class for the result sheet (e.g. Class 4, JHS 2):');
  if (!cls) return;
  const term = prompt('Term (e.g. Term 1):');
  if (!term) return;
  const w = pdOpenWindow();
  if (!w) return;

  const { data, error } = await sb.from('results')
    .select('*, students(full_name, class)')
    .eq('school_id', currentUserData.school_id)
    .eq('term', term)
    .eq('status', 'approved')
    .eq('students.class', cls);
  const records = (data || []).filter(r => r.students?.class === cls);
  if (error || !records.length) {
    w.close();
    alert(error ? 'Error loading results: ' + error.message : 'No approved results found for ' + cls + ' · ' + term + '.');
    return;
  }
  logReportGeneration('class_result_sheet');

  const subjects = [...new Set(records.map(r => r.subject).filter(Boolean))].sort();
  const byStudent = {};
  records.forEach(r => {
    const st = byStudent[r.student_id] = byStudent[r.student_id] || { name: r.students?.full_name, scores: {}, total: 0, count: 0 };
    const score = parseFloat(r.score) || 0;
    st.scores[r.subject] = { score, grade: r.grade || calcGrade(score, getStageKeyForClass(cls)) };
    st.total += score;
    st.count++;
  });
  const rows = pdRanked(Object.values(byStudent), s => s.total);

  const table = pdTable(
    [['Position', 'c'], ['Student'], ...subjects.map(s => [s, 'c']), ['Total', 'c b'], ['Average', 'c b']],
    rows.map(r => [ordinal(r._rank), `<span class="b">${pdText(r.name)}</span>`,
      ...subjects.map(s => r.scores[s] ? `${r.scores[s].score} (${pdEsc(r.scores[s].grade)})` : '--'),
      +r.total.toFixed(1), r.count ? Math.round(r.total / r.count * 10) / 10 : 0]));
  await pdPrint(pdPage(`Class Result Sheet - ${cls} ${term}`,
    pdHeader('Class Result Sheet', `${cls} · ${term} · ${rows.length} students`) + table
    + pdSignatures(['Class Teacher', 'Head Teacher']) + pdFooter(), { landscape: true }), w);
}

// All students in a class, ranked, for one subject and term.
async function generateSubjectResultSheetReport() {
  const cls = prompt('Class (e.g. Class 4, JHS 2):');
  if (!cls) return;
  const subject = prompt('Subject (e.g. Mathematics):');
  if (!subject) return;
  const term = prompt('Term (e.g. Term 1):');
  if (!term) return;
  const w = pdOpenWindow();
  if (!w) return;

  const { data, error } = await sb.from('results')
    .select('*, students(full_name, class)')
    .eq('school_id', currentUserData.school_id)
    .eq('term', term)
    .eq('subject', subject)
    .eq('status', 'approved')
    .eq('students.class', cls);
  const records = (data || []).filter(r => r.students?.class === cls);
  if (error || !records.length) {
    w.close();
    alert(error ? 'Error loading results: ' + error.message : 'No approved ' + subject + ' results found for ' + cls + ' · ' + term + '.');
    return;
  }
  logReportGeneration('subject_result_sheet');

  const ranked = pdRanked(records, r => parseFloat(r.score) || 0);
  const average = Math.round(ranked.reduce((a, r) => a + (parseFloat(r.score) || 0), 0) / ranked.length * 10) / 10;
  await pdPrint(pdPage(`${subject} Result Sheet - ${cls} ${term}`,
    pdHeader(`${subject} Result Sheet`, `${cls} · ${term}`)
    + `<p class="note">${ranked.length} students · Subject average: <strong>${average}</strong></p>`
    + pdTable([['Position', 'c'], ['Student'], ['Score', 'c'], ['Grade', 'c']],
      ranked.map(r => [ordinal(r._rank), pdText(r.students?.full_name), pdText(r.score), pdText(r.grade || calcGrade(parseFloat(r.score) || 0, getStageKeyForClass(cls)))]))
    + pdSignatures(['Subject Teacher', 'Head Teacher']) + pdFooter()), w);
}

// Prints the positions last saved from the Positions panel in Results.
async function pdSavedPositions(logKey, title, build) {
  const cls = prompt('Class (e.g. Class 4, JHS 2):');
  if (!cls) return;
  const term = prompt('Term (e.g. Term 1):');
  if (!term) return;
  const w = pdOpenWindow();
  if (!w) return;

  const { data, error } = await sb.from('student_positions')
    .select('*, students(full_name)')
    .eq('school_id', currentUserData.school_id)
    .eq('class', cls)
    .eq('term', term)
    .order('position');
  if (error || !data?.length) {
    w.close();
    alert(error ? 'Error loading positions: ' + error.message : 'No saved positions found for ' + cls + ' · ' + term + '. Go to Results → Positions, calculate, then Save Positions first.');
    return;
  }
  logReportGeneration(logKey);
  await pdPrint(pdPage(`${title} - ${cls} ${term}`, pdHeader(title, `${cls} · ${term}`) + build(data)
    + pdSignatures(['Class Teacher', 'Head Teacher']) + pdFooter()), w);
}

function pdPositionTable(list) {
  return pdTable([['Position', 'c'], ['Student'], ['Subjects', 'c'], ['Total', 'c'], ['Average', 'c']],
    list.map(p => [ordinal(p.position), `<span class="b">${pdText(p.students?.full_name)}</span>`,
      pdText(p.subject_count), (parseFloat(p.total_score) || 0).toFixed(1), pdText(p.average_score) + '%']));
}

function generatePositionRankingReport() {
  return pdSavedPositions('position_ranking_report', 'Class Position Report', pdPositionTable);
}

function generateTopLowestPerformersReport() {
  return pdSavedPositions('top_lowest_performers_report', 'Top and Lowest Performers', data => {
    const top = data.slice(0, 5);
    const bottom = [...data].reverse().slice(0, 5).filter(p => !top.includes(p));
    return `<h2>Top Performers</h2>${pdPositionTable(top)}<h2>Needs Support</h2>${pdPositionTable(bottom)}`;
  });
}

// ══════════════════════════════════════════════════
// RECEIPTS, STATEMENTS AND FEE REPORTS
// ══════════════════════════════════════════════════
function buildReceiptHTML(fee) {
  const student = fee.students || (currentProfileStudent?.id === fee.student_id ? currentProfileStudent : {}) || {};
  const receiptNo = fee.transaction_id || ('RCP-' + fee.id.slice(0, 8).toUpperCase());
  // What is still owed, when it is known for this record.
  const balance = fee._balance ?? Math.max(0, (parseFloat(fee.total_amount) || 0) - (parseFloat(fee.amount) || 0));
  const rows = [
    ['Receipt No.', receiptNo], ['Student', student.full_name], ['Admission No.', student.admission_no],
    ['Class', student.class], ['Fee Category', fee.category || 'Tuition'], ['Academic Year', fee.academic_year],
    ['Term', fee.term], ['Parent', student.parent_name], ['Payment Method', fee.payment_method || 'Cash'],
    ['Date', fee.payment_date ? pdDate(fee.payment_date) : ''], ['Received By', fee.cashier_name || currentUserData?.full_name],
    ['Outstanding Balance', pdMoney(balance)]
  ].filter(r => r[1]);
  return `
  <div class="pd" style="width:520px;padding:24px;">
    <style>${pdStyles()}</style>
    ${pdHeader('Official Receipt', fee.paid === true ? 'Paid' : 'Part payment')}
    <div class="box c" style="margin-bottom:12px;"><div class="note" style="margin:0;">Amount Received</div><div style="font-size:26px;font-weight:700;">${pdMoney(fee.amount)}</div></div>
    <table class="kv"><tbody>${rows.map(r => `<tr><td>${r[0]}</td><td class="b">${pdEsc(r[1])}</td></tr>`).join('')}</tbody></table>
    ${pdSignatures(["Cashier's Signature"])}
    ${pdFooter()}
  </div>`;
}

function printReceipt(feeId) {
  if (!requirePermission('print_receipts')) return;
  const fee = findFeeRecordById(feeId);
  if (!fee) return;
  logReportGeneration('receipt');
  const isReprint = (fee.reprint_count || 0) > 0;
  logAudit(isReprint ? 'Receipt Reprinted' : 'Receipt Printed', `${fee.students?.full_name || currentProfileStudent?.full_name || '--'} — ₵${fee.amount}`);
  sb.from('fees').update({ reprint_count: (fee.reprint_count || 0) + 1 }).eq('id', feeId).then(() => {});
  pdPrint(pdPage('Payment Receipt', `<div style="display:flex;justify-content:center;">${buildReceiptHTML(fee)}</div>`));
}

// Used by both the print window and the PDF download, so they stay identical.
function buildFeeStatementHTML(s, fees) {
  const paid = pdSum(fees.filter(f => f.paid === true));
  const balance = pdSum(fees.filter(f => f.paid !== true));
  return `
  <div class="pd" style="width:680px;padding:24px;">
    <style>${pdStyles()}</style>
    ${pdHeader('Student Fee Statement', pdLongDate())}
    <div class="box info" style="margin-bottom:12px;">
      <div><small>Student</small><strong>${pdText(s.full_name)}</strong></div>
      <div><small>Class</small><strong>${pdText(s.class)}</strong></div>
      <div><small>Parent Contact</small><strong>${pdText(s.parent_contact)}</strong></div>
      <div><small>Total Paid</small><strong>${pdMoney(paid)}</strong></div>
      <div><small>Balance Owed</small><strong>${pdMoney(balance)}</strong></div>
      <div><small>Total Billed</small><strong>${pdMoney(paid + balance)}</strong></div>
    </div>
    ${pdTable([['#', 'c'], ['Category'], ['Amount', 'r'], ['Method'], ['Reference'], ['Status', 'c'], ['Date', 'c']],
      fees.map((f, i) => [i + 1, pdText(f.category || 'Tuition'), pdMoney(f.amount),
        f.paid === true || f.paid === 'partial' ? pdText(f.payment_method || 'Cash') : '--',
        pdText(f.transaction_id), pdFeeStatus(f), pdDate(f.payment_date)]))}
    ${pdSignatures(["Accountant's Signature", "Head Teacher's Signature"])}
    ${pdFooter()}
  </div>`;
}

function printStudentFees() {
  if (!currentProfileStudent) return;
  logReportGeneration('fee_statement');
  logAudit('Statement Generated', currentProfileStudent.full_name);
  pdPrint(pdPage(`${currentProfileStudent.full_name} - Fee Statement`,
    `<div style="display:flex;justify-content:center;">${buildFeeStatementHTML(currentProfileStudent, currentProfileFees)}</div>`));
}

function generateFeeCollectionReport(period) {
  if (!allFees.length) { alert('No fee records to report on.'); return; }
  const now = new Date();
  let from, label, range;
  if (period === 'daily') { from = new Date(now); from.setHours(0, 0, 0, 0); label = 'Daily Collection Report'; range = pdLongDate(now); }
  else if (period === 'weekly') { from = new Date(now.getTime() - 7 * 86400000); label = 'Weekly Collection Report'; range = 'Last 7 days'; }
  else if (period === 'monthly') { from = new Date(now.getFullYear(), now.getMonth(), 1); label = 'Monthly Collection Report'; range = now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); }
  else { from = new Date(now.getFullYear(), 0, 1); label = 'Annual Collection Report'; range = String(now.getFullYear()); }

  const rows = allFees.filter(f => (f.paid === true || f.paid === 'partial') && f.payment_date && new Date(f.payment_date) >= from);
  logReportGeneration('financial_report');
  const total = pdSum(rows);
  pdPrint(pdPage(label, pdHeader(label, range)
    + `<p class="note">${rows.length} payment(s) · Total collected: <strong>${pdMoney(total)}</strong></p>`
    + pdTable([['Date'], ['Student'], ['Class'], ['Category'], ['Amount', 'r'], ['Method']],
      rows.map(f => [pdDate(f.payment_date), pdText(f.students?.full_name), pdText(f.students?.class), pdText(f.category || 'Tuition'), pdMoney(f.amount), pdText(f.payment_method || 'Cash')]),
      ['Total', '', '', '', pdMoney(total), ''])
    + pdSignatures(["Accountant's Signature", "Head Teacher's Signature"]) + pdFooter()));
}

function generateOutstandingFeesReport(mode) {
  const rows = allFees.filter(f => f.paid !== true && parseFloat(f.amount || 0) >= 0 && (f.total_amount ? parseFloat(f.total_amount) > parseFloat(f.amount || 0) : f.paid === false));
  if (!rows.length) { alert('No outstanding balances found.'); return; }
  logReportGeneration('financial_report');
  const owing = f => Math.max(0, (parseFloat(f.total_amount) || 0) - (parseFloat(f.amount) || 0));

  if (mode === 'excel') {
    exportRowsToExcel(rows.map(f => ({
      Student: f.students?.full_name || '--', Class: f.students?.class || '--', Category: f.category || 'Tuition',
      'Amount Paid': parseFloat(f.amount || 0), 'Total Fee': parseFloat(f.total_amount || 0),
      Balance: owing(f), Status: f.paid === 'partial' ? 'Partial' : 'Unpaid'
    })), 'outstanding-fees-' + new Date().toISOString().split('T')[0] + '.xlsx');
    return;
  }

  const total = rows.reduce((s, f) => s + owing(f), 0);
  pdPrint(pdPage('Outstanding Fees Report', pdHeader('Outstanding Fees Report', pdLongDate())
    + `<p class="note">${rows.length} record(s) · Total outstanding: <strong>${pdMoney(total)}</strong></p>`
    + pdTable([['Student'], ['Class'], ['Category'], ['Balance', 'r'], ['Status', 'c']],
      rows.map(f => [pdText(f.students?.full_name), pdText(f.students?.class), pdText(f.category || 'Tuition'), pdMoney(owing(f)), pdFeeStatus(f)]),
      ['Total', '', '', pdMoney(total), ''])
    + pdFooter()));
}

function generateClassFeeReport() {
  const cls = document.getElementById('classFeeReportSelect').value;
  if (!cls) { alert('Please select a class.'); return; }
  const rows = allFees.filter(f => f.students?.class === cls);
  if (!rows.length) { alert('No fee records found for ' + cls + '.'); return; }
  logReportGeneration('financial_report');

  const collected = pdSum(rows.filter(f => f.paid === true || f.paid === 'partial'));
  const outstanding = rows.reduce((s, f) => s + (f.paid === true ? 0 : Math.max(0, (parseFloat(f.total_amount) || parseFloat(f.amount) || 0) - (f.paid === 'partial' ? parseFloat(f.amount) || 0 : 0))), 0);
  pdPrint(pdPage(`Class Fee Report - ${cls}`, pdHeader('Class Fee Report', cls)
    + `<p class="note">Collected: <strong>${pdMoney(collected)}</strong> · Outstanding: <strong>${pdMoney(outstanding)}</strong></p>`
    + pdTable([['Student'], ['Category'], ['Amount', 'r'], ['Status', 'c'], ['Date', 'c']],
      rows.map(f => [pdText(f.students?.full_name), pdText(f.category || 'Tuition'), pdMoney(f.amount), pdFeeStatus(f), pdDate(f.payment_date)]))
    + pdSignatures(["Accountant's Signature", "Head Teacher's Signature"]) + pdFooter()));
}

function printFinancialReport() {
  const fees = allFees;
  if (!fees.length) { alert('No fee records to report.'); return; }
  logReportGeneration('financial_report');
  const collected = pdSum(fees.filter(f => f.paid === true));
  const outstanding = pdSum(fees.filter(f => f.paid !== true));
  const byCategory = {};
  fees.forEach(f => {
    const cat = byCategory[f.category || 'Tuition'] = byCategory[f.category || 'Tuition'] || { collected: 0, outstanding: 0 };
    cat[f.paid === true ? 'collected' : 'outstanding'] += parseFloat(f.amount) || 0;
  });
  pdPrint(pdPage('Financial Report', pdHeader('Financial Report', pdLongDate())
    + `<div class="box info"><div><small>Total Collected</small><strong>${pdMoney(collected)}</strong></div>
       <div><small>Outstanding</small><strong>${pdMoney(outstanding)}</strong></div>
       <div><small>Records</small><strong>${fees.length}</strong></div></div>`
    + '<h2>By Category</h2>'
    + pdTable([['Category'], ['Collected', 'r'], ['Outstanding', 'r']],
      Object.entries(byCategory).map(([name, v]) => [pdEsc(name), pdMoney(v.collected), pdMoney(v.outstanding)]),
      ['Total', pdMoney(collected), pdMoney(outstanding)])
    + '<h2>All Records</h2>'
    + pdTable([['Student'], ['Category'], ['Amount', 'r'], ['Method'], ['Status', 'c'], ['Date', 'c']],
      fees.map(f => [pdText(f.students?.full_name), pdText(f.category || 'Tuition'), pdMoney(f.amount),
        f.paid === true || f.paid === 'partial' ? pdText(f.payment_method || 'Cash') : '--', pdFeeStatus(f), pdDate(f.payment_date)]))
    + pdSignatures(["Accountant's Signature", "Head Teacher's Signature"]) + pdFooter()));
}

// ══════════════════════════════════════════════════
// STUDENT, ADMISSION, ATTENDANCE, PROMOTION, TIMETABLE
// ══════════════════════════════════════════════════
function pdKeyValues(pairs) {
  return `<table class="kv"><tbody>${pairs.map(p => `<tr><td>${pdEsc(p[0])}</td><td class="b">${pdText(p[1])}</td></tr>`).join('')}</tbody></table>`;
}

function printStudentProfileSheet() {
  if (!currentProfileStudent) return;
  const s = currentProfileStudent;
  logReportGeneration('student_information_sheet');
  logAudit('Student Profile Printed', s.full_name + ' — Information Sheet', { recordId: s.id });

  const scores = currentProfileResults.map(r => parseFloat(r.score)).filter(v => !isNaN(v));
  const average = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) + '%' : null;
  const rate = currentProfileAttendance.length ? Math.round(currentProfileAttendance.filter(a => a.status === 'present').length / currentProfileAttendance.length * 100) + '%' : null;
  const owed = pdSum(currentProfileFees.filter(f => f.paid !== true));
  const status = s.status || 'active';

  const body = `
    ${pdHeader('Student Information Sheet', s.class || '')}
    <div style="display:flex;gap:14px;align-items:center;">
      ${s.photo_url ? `<img src="${pdEsc(s.photo_url)}" alt="" style="width:76px;height:90px;object-fit:cover;" />` : ''}
      <div><div style="font-size:18px;font-weight:700;">${pdText(s.full_name)}</div>
      <div class="note">${pdText(s.class)} · Status: ${pdEsc(status.charAt(0).toUpperCase() + status.slice(1))}</div></div>
    </div>
    <div class="two">
      <div><h2>Personal</h2>${pdKeyValues([['Gender', s.gender], ['Date of Birth', s.dob ? pdDate(s.dob) : ''], ['Place of Birth', s.place_of_birth], ['Nationality', s.nationality], ['Religion', s.religion], ['Blood Group', s.blood_group], ['Medical Conditions', s.medical_conditions], ['Allergies', s.allergies]])}</div>
      <div><h2>Academic</h2>${pdKeyValues([['Admission Number', s.admission_no], ['Admission Date', s.admission_date ? pdDate(s.admission_date) : ''], ['House', s.house], ['Current Average', average], ['Attendance Rate', rate], ['Outstanding Fees', pdMoney(owed)]])}
      <h2>Contact</h2>${pdKeyValues([['Address', s.address], ['GPS Address', s.gps_address], ['Student Phone', s.student_phone], ['Student Email', s.student_email]])}</div>
    </div>
    <h2>Guardian</h2>
    ${pdKeyValues([['Name', s.parent_name], ['Relationship', s.guardian_relationship], ['Phone', s.parent_contact], ['Email', s.parent_email], ['Occupation', s.guardian_occupation], ['Emergency Contact', s.guardian_emergency_contact]])}
    ${pdSignatures(['Class Teacher', 'Head Teacher'])}
    ${pdFooter()}`;
  pdPrint(pdPage(`${s.full_name} - Student Information Sheet`, body));
}

function printAdmissionApplication() {
  const a = allAdmissions.find(x => x.id === currentAdmissionId);
  if (!a) return;
  logReportGeneration('admission_application');
  const body = pdHeader('Admission Application', a.application_date ? 'Applied ' + pdDate(a.application_date) : '')
    + '<h2>Applicant</h2>'
    + pdKeyValues([['Name', a.full_name], ['Gender', a.gender], ['Date of Birth', a.dob ? pdDate(a.dob) : ''], ['Class Applied For', a.desired_class], ['Address', a.address]])
    + '<h2>Parent or Guardian</h2>'
    + pdKeyValues([['Name', a.parent_name], ['Phone', a.parent_contact]])
    + '<h2>Decision</h2>'
    + pdKeyValues([['Admission Fee', pdMoney(a.admission_fee_amount) + (a.admission_fee_paid ? ' (Paid)' : ' (Unpaid)')], ['Status', String(a.status || '').replace(/^./, c => c.toUpperCase())]])
    + pdSignatures(['Reviewed By', 'Head Teacher', 'Date']) + pdFooter();
  pdPrint(pdPage(`Admission Application - ${a.full_name}`, body));
}

function printAttendanceSheet() {
  const cls = document.getElementById('attClassFilter')?.value;
  const date = document.getElementById('attDate')?.value;
  if (!cls || !date) { alert('Please select a class and date first.'); return; }
  if (!attStudents.length) { alert('No students loaded. Please select a class and date.'); return; }
  logReportGeneration('attendance_sheet');

  const statuses = ['present', 'absent', 'late', 'excused'];
  const rows = attStudents.map((s, i) => {
    const status = document.querySelector(`input[name="att-${s.id}"]:checked`)?.value;
    return [i + 1, pdText(s.full_name), ...statuses.map(x => status === x ? '✓' : '')];
  });
  const count = id => pdEsc(document.getElementById(id).textContent);
  const body = pdHeader('Attendance Sheet', `${cls} · ${pdLongDate(date + 'T00:00:00')}`)
    + `<p class="note">Present: <strong>${count('attPresentCount')}</strong> · Absent: <strong>${count('attAbsentCount')}</strong> · Late: <strong>${count('attLateCount')}</strong> · Excused: <strong>${count('attExcusedCount')}</strong> · Total: <strong>${count('attTotalCount')}</strong></p>`
    + pdTable([['#', 'c'], ['Student'], ['Present', 'c'], ['Absent', 'c'], ['Late', 'c'], ['Excused', 'c']], rows)
    + pdSignatures(['Class Teacher', 'Head Teacher', 'Date']) + pdFooter();
  pdPrint(pdPage(`Attendance Sheet - ${cls}`, body));
}

function printAttHistory() {
  const d = window._attHistoryData;
  if (!d) return;
  logReportGeneration('attendance_history');
  const body = pdHeader('Attendance History', `${d.cls || 'All Classes'} · ${d.from} to ${d.to}`)
    + `<p class="note">Rate: <strong>${d.pct}%</strong> · Present: <strong>${d.present}</strong> · Absent: <strong>${d.absent}</strong> · Late: <strong>${d.late}</strong> · Excused: <strong>${d.excused}</strong> · Total: <strong>${d.total}</strong></p>`
    + pdTable([['Date'], ['Student'], ['Class'], ['Status', 'c']],
      d.records.map(r => [pdDate(r.date + 'T00:00:00'), pdText(r.students?.full_name), pdText(r.students?.class), pdText(String(r.status || '').replace(/^./, c => c.toUpperCase()))]))
    + pdFooter();
  pdPrint(pdPage('Attendance History', body));
}

async function printPromotionReport(type) {
  // type: 'promoted' | 'repeated' | 'graduated' | 'all'
  const year = prompt('Enter academic year for the report (e.g. 2024/2025):');
  if (!year) return;
  const w = pdOpenWindow();
  if (!w) return;

  let query = sb.from('promotion_history')
    .select('*')
    .eq('school_id', currentUserData.school_id)
    .eq('academic_year', year)
    .order('from_class').order('student_name');
  if (type !== 'all') query = query.eq('status', type);

  const { data } = await query;
  if (!data?.length) {
    w.close();
    alert('No records found for ' + year + (type !== 'all' ? ' (' + type + ')' : '') + '.');
    return;
  }
  logReportGeneration('promotion_report');
  const title = { promoted: 'Promotion List', repeated: 'Repeating Students', graduated: 'Graduating Students', all: 'Class Transition Report' }[type];
  const body = pdHeader(title, year) + `<p class="note">Total: <strong>${data.length}</strong> students</p>`
    + pdTable([['#', 'c'], ['Student'], ['From'], ['To'], ['Date', 'c'], ['Status', 'c']],
      data.map((r, i) => [i + 1, pdText(r.student_name), pdText(r.from_class), pdText(r.to_class), pdDate(r.promotion_date), pdText(String(r.status || '').replace(/^./, c => c.toUpperCase()))]))
    + pdSignatures(['Head Teacher', 'Date']) + pdFooter();
  await pdPrint(pdPage(`${title} ${year}`, body), w);
}

function printTeacherTimetable() {
  const subjects = window.teacherSubjects || [];
  const classes = window.teacherClasses || [];
  const name = currentUserData?.full_name || 'Teacher';
  const body = pdHeader('Teaching Assignment', name)
    + pdKeyValues([['Assigned Classes', classes.join(', ') || 'None'], ['Assigned Subjects', subjects.join(', ') || 'None']])
    + '<p class="note" style="margin-top:10px;">Contact administration for period times.</p>' + pdFooter();
  pdPrint(pdPage(`Teaching Assignment - ${name}`, body));
}

// ══════════════════════════════════════════════════
// SUBSCRIPTION INVOICES (issued by Crestonic, not by the school)
// ══════════════════════════════════════════════════
function pdInvoice(p, customer, plan, amount) {
  const body = `
    <div class="pd-title" style="margin-top:0;border-bottom:2px solid #0f1f3d;">
      <div><div class="pd-school">Crestonic Solutions</div><div class="pd-motto">Your Growth, Our Mission</div></div>
      <span><strong>SUBSCRIPTION INVOICE</strong><br />${pdText(p.invoice_number || 'INV-' + p.id.slice(0, 8).toUpperCase())}</span>
    </div>
    ${pdKeyValues([['Billed To', customer], ['Plan', plan], ['Billing Cycle', String(p.billing_cycle || '').replace(/^./, c => c.toUpperCase())], ['Amount', amount], ['Status', String(p.status || '').replace(/^./, c => c.toUpperCase())], ['Payment Method', p.payment_method], ['Reference', p.reference], ['Date', p.paid_at ? pdLongDate(p.paid_at) : '']])}
    <div class="foot"><span>Crestonic School Management System</span><span>Printed ${pdLongDate()}</span></div>`;
  pdPrint(pdPage('Invoice', body));
}

function printSubInvoice(paymentId) {
  const p = currentSubPayments.find(x => x.id === paymentId);
  if (!p) return;
  logReportGeneration('invoice');
  pdInvoice(p, currentUserData?.schools?.name, SUBSCRIPTION_PLANS[p.plan]?.name || p.plan, pdMoney(p.amount));
}

function saViewInvoice(paymentId) {
  const p = saAllPayments.find(x => x.id === paymentId) || saRevenuePaymentsCache.find(x => x.id === paymentId);
  if (!p) return;
  pdInvoice(p, p.schools?.name, saPlanLabel(p.plan), saFmtMoney(p.amount));
}

// ══════════════════════════════════════════════════
// CERTIFICATE FACE (preview, print and PDF)
// ══════════════════════════════════════════════════
const CERT_GOLD = '#b8892d';
const CERT_SCRIPT = "'Great Vibes', 'Brush Script MT', cursive";

// The frame is one SVG so it stays sharp in print and in the PDF.
function certFrame(style, w, h, ink, accent) {
  if (style === 'none') return '';
  const rect = (inset, color, width) =>
    `<rect x="${inset}" y="${inset}" width="${w - inset * 2}" height="${h - inset * 2}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
  const corners = art => [[0, 0, 1, 1], [w, 0, -1, 1], [0, h, 1, -1], [w, h, -1, -1]]
    .map(([x, y, sx, sy]) => `<g transform="translate(${x} ${y}) scale(${sx} ${sy})">${art}</g>`).join('');

  let lines;
  if (style === 'double') {
    lines = rect(12, ink, 4) + rect(19, ink, 1) + rect(27, accent, 1.5)
      + corners(`<rect x="19" y="19" width="16" height="16" fill="#fff" stroke="${accent}" stroke-width="1.5"/><rect x="24" y="24" width="6" height="6" fill="${ink}"/>`);
  } else if (style === 'ornate') {
    lines = rect(10, ink, 14) + rect(21, CERT_GOLD, 2.5) + rect(29, CERT_GOLD, 0.8)
      + corners(`<path d="M3 3H92C70 10 52 12 42 22C32 32 24 44 22 58C16 44 12 70 3 92Z" fill="${ink}"/>
        <path d="M17 82C19 46 46 19 82 17M28 74C32 50 50 32 74 28M42 42C54 34 62 46 54 52C48 56 42 48 48 45" fill="none" stroke="${CERT_GOLD}" stroke-width="1.8"/>
        <circle cx="21" cy="21" r="7" fill="${accent}" stroke="${CERT_GOLD}" stroke-width="2"/>`);
  } else {
    lines = rect(11, ink, 16) + rect(23, CERT_GOLD, 3) + rect(30, CERT_GOLD, 0.8)
      + corners(`<path d="M3 3H74L3 74Z" fill="${ink}"/><path d="M3 3H52L3 52Z" fill="${accent}"/>
        <path d="M80 3L3 80" stroke="${CERT_GOLD}" stroke-width="3" fill="none"/>`);
  }
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="position:absolute;left:0;top:0;pointer-events:none;">${lines}</svg>`;
}

// Gold award seal with ribbons, carrying the school's initials.
function certSeal(initials, ink, accent) {
  const points = Array.from({ length: 64 }, (_, i) => {
    const r = i % 2 ? 36 : 40, angle = i * Math.PI / 32;
    return `${(50 + r * Math.cos(angle)).toFixed(1)},${(42 + r * Math.sin(angle)).toFixed(1)}`;
  }).join(' ');
  return `<svg width="94" height="108" viewBox="0 0 100 115">
    <path d="M33 62L19 108L33 101L42 113L52 70Z" fill="${ink}"/>
    <path d="M67 62L81 108L67 101L58 113L48 70Z" fill="${accent}"/>
    <polygon points="${points}" fill="${CERT_GOLD}"/>
    <circle cx="50" cy="42" r="30" fill="#fbf3dc" stroke="#8a6418" stroke-width="1.5"/>
    <circle cx="50" cy="42" r="26" fill="none" stroke="${CERT_GOLD}" stroke-width="1"/>
    <text x="50" y="49" text-anchor="middle" font-family="Georgia, serif" font-size="${initials.length > 3 ? 14 : 19}" font-weight="700" fill="${ink}">${pdEsc(initials)}</text>
  </svg>`;
}

// The sentence under the name. A school's own wording may use
// {name}, {class}, {year}, {title} and {school}.
function certWording(t, student, cert, school, title) {
  const values = { name: student.full_name, class: student.class, year: cert.academic_year, title, school };
  const custom = String(t.body_text || '').trim();
  if (custom) {
    return pdEsc(custom)
      .replace(/\{(name|class|year|title|school)\}/g, (_, k) => `<strong>${pdEsc(values[k] || '')}</strong>`)
      .replace(/\n/g, '<br />');
  }
  const who = [student.class ? `of <strong>${pdEsc(student.class)}</strong>` : '', student.admission_no ? `(Admission No. ${pdEsc(student.admission_no)})` : ''].filter(Boolean).join(' ');
  return `${who ? who + ', ' : ''}has been awarded this <strong>${pdEsc(title)}</strong>${cert.academic_year ? ` for the <strong>${pdEsc(cert.academic_year)}</strong> academic year` : ''}.`;
}

function renderCertificateFace(template, branding, student, cert, qrDataUrl) {
  const t = { ...CERT_TEMPLATE_DEFAULTS, ...template };
  const design = t.design === 'classic' ? certClassic : t.design === 'elegant' ? certElegant : certModern;
  return design(template, branding, student, cert, qrDataUrl);
}

// Values every design needs.
function certParts(template, branding, student, cert) {
  const t = { ...CERT_TEMPLATE_DEFAULTS, ...template };
  const b = branding || BRANDING_DEFAULTS;
  const portrait = t.orientation === 'portrait';
  const school = previewSchoolName(b);
  const title = String(t.title || 'Certificate').trim();
  const match = title.match(/^certificate of (.+)$/i) || title.match(/^(.+?) certificate$/i);
  const image = (url, style) => url ? `<img src="${pdEsc(url)}" crossorigin="anonymous" alt="" style="${style}" />` : '';
  return {
    t, b, portrait, school, title, match, image,
    W: portrait ? 620 : 900, H: portrait ? 900 : 620,
    accent: pdColor(t.border_color, '#f97316'),
    ink: pdColor(b.secondary_color, '#0f1f3d'),
    sizes: CERT_FONT_SIZES[t.font_size] || CERT_FONT_SIZES.medium,
    big: match ? 'Certificate' : title,
    issued: cert.date_issued ? pdLongDate(cert.date_issued) : pdLongDate(),
    wording: certWording(t, student, cert, school, title),
    signature: url => image(url, 'max-height:36px;max-width:150px;object-fit:contain;'),
    photo: (style) => (t.show_student_photo && student.photo_url)
      ? `<img src="${pdEsc(student.photo_url)}" alt="" style="width:86px;height:86px;object-fit:cover;border-radius:${t.photo_shape === 'circle' ? '50%' : '4px'};${style}" />` : ''
  };
}

function certSignLine(content, label, ink, width) {
  return `<div style="width:${width}px;text-align:center;">
    <div style="height:36px;display:flex;align-items:flex-end;justify-content:center;">${content}</div>
    <div style="border-top:2px solid ${ink};padding-top:4px;font-size:12px;font-weight:700;color:${ink};">${label}</div>
  </div>`;
}

// Bold corner blocks, ring arcs, a starburst behind the name and three signatures.
function certModern(template, branding, student, cert, qrDataUrl) {
  const p = certParts(template, branding, student, cert);
  const { t, b, W, H, ink, accent, portrait, sizes, image } = p;
  const font = "'Plus Jakarta Sans',Arial,sans-serif";

  const burst = Array.from({ length: 40 }, (_, i) => {
    const r = i % 2 ? 0.86 : 1, angle = i * Math.PI / 20;
    return `${(W / 2 + r * 205 * Math.cos(angle)).toFixed(1)},${(H / 2 + 6 + r * 190 * Math.sin(angle)).toFixed(1)}`;
  }).join(' ');
  // Smaller on a narrow page, so the signatures stay clear of the lower block.
  const scale = portrait ? 0.65 : 0.8;
  const corner = `<path d="M${W - 300} 0H${W}V150L${W - 45} 188Q${W - 85} 196 ${W - 112} 168L${W - 262} 38Z" fill="${accent}"/>
    <path d="M${W - 262} 0H${W}V128L${W - 50} 160Q${W - 80} 166 ${W - 102} 146L${W - 244} 24Q${W - 262} 8 ${W - 262} 0Z" fill="${ink}"/>`;
  const art = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="position:absolute;left:0;top:0;">
    <path d="M24 24H${W - 46}L${W - 24} 46V${H - 24}H46L24 ${H - 46}Z" fill="none" stroke="${accent}" stroke-width="2"/>
    <polygon points="${burst}" fill="${ink}" opacity="0.08"/>
    <circle cx="22" cy="22" r="92" fill="none" stroke="${ink}" stroke-width="34" opacity="0.18"/>
    <circle cx="${W - 22}" cy="${H - 22}" r="92" fill="none" stroke="${ink}" stroke-width="34" opacity="0.18"/>
    <g transform="translate(${W} 0) scale(${scale}) translate(${-W} 0)">${corner}</g>
    <g transform="rotate(180 ${W / 2} ${H / 2}) translate(${W} 0) scale(${scale}) translate(${-W} 0)">${corner}</g>
  </svg>`;

  const width = portrait ? 150 : 170;
  const footer = t.footer_layout === 'minimal' ? '' : `<div style="display:flex;justify-content:space-between;align-items:flex-end;width:${portrait ? 500 : 610}px;margin:0 0 0 ${portrait ? 12 : 180}px;">
    ${certSignLine('', 'Class Teacher', ink, width)}
    ${certSignLine(p.signature(b.assistant_signature_url), 'Assistant Head', ink, width)}
    ${certSignLine(p.signature(b.signature_url), 'Head Teacher', ink, width)}
  </div>`;

  return `
  <div style="width:${W}px;height:${H}px;background:#fff;position:relative;box-sizing:border-box;overflow:hidden;font-family:${font};color:#2b3044;text-align:center;-webkit-print-color-adjust:exact;print-color-adjust:exact;">
    ${art}
    ${t.watermark_text ? `<div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%) rotate(-30deg);font-size:70px;font-weight:800;color:${ink};opacity:${Number(t.watermark_opacity) || 0.08};white-space:nowrap;">${pdEsc(t.watermark_text)}</div>` : ''}
    ${image(b.logo_url, `position:absolute;left:44px;top:42px;width:${portrait ? 70 : 84}px;height:${portrait ? 70 : 84}px;object-fit:contain;`)}
    <div style="position:relative;height:100%;box-sizing:border-box;padding:${portrait ? '130px 48px 150px' : '46px 60px 48px'};display:flex;flex-direction:column;justify-content:space-between;">
      <div style="max-width:${portrait ? 520 : 500}px;margin:0 auto;font-size:${portrait ? 19 : 20}px;font-weight:800;color:${ink};text-transform:uppercase;line-height:1.3;">${pdEsc(p.school)}
        ${b.motto ? `<div style="font-size:11px;font-weight:600;color:#6b7280;text-transform:none;">${pdEsc(b.motto)}</div>` : ''}</div>
      <div>
        <div style="font-size:${p.match ? sizes.title + (portrait ? 30 : 40) : sizes.title + 10}px;font-weight:800;color:${ink};text-transform:uppercase;line-height:1.05;letter-spacing:1px;">${pdEsc(p.big)}</div>
        ${p.match ? `<div style="font-size:${sizes.title + 2}px;font-weight:800;color:${ink};text-transform:uppercase;line-height:1.2;">of ${pdEsc(p.match[1])}</div>` : ''}
        <div style="display:inline-block;background:${accent};color:#fff;font-size:${sizes.body + 8}px;font-weight:700;line-height:1;padding:7px 18px 12px;border-radius:10px;margin-top:10px;">Presented to</div>
        <div style="font-size:${sizes.name - 8}px;font-weight:800;color:#1c2333;text-transform:uppercase;margin-top:14px;">${pdEsc(student.full_name || 'Student Name')}</div>
        <div style="width:${portrait ? 440 : 560}px;height:2px;background:#1c2333;margin:4px auto 10px;"></div>
        <div style="font-size:${sizes.body + 2}px;line-height:1.55;max-width:${portrait ? 470 : 620}px;margin:0 auto;">${p.wording}</div>
        <div style="font-size:${sizes.body + 5}px;font-weight:800;color:#1c2333;text-transform:uppercase;margin-top:8px;">${p.issued}</div>
      </div>
      <div>${footer}</div>
    </div>
    ${p.photo(`position:absolute;left:52px;top:${portrait ? 300 : 190}px;border:3px solid ${accent};`)}
    ${t.footer_layout === 'signatures-stamp' ? image(b.stamp_url, `position:absolute;right:52px;top:${portrait ? 640 : 340}px;width:84px;height:84px;object-fit:contain;`) : ''}
    ${qrDataUrl ? `<img src="${qrDataUrl}" alt="" style="position:absolute;right:52px;top:${portrait ? 300 : 200}px;width:62px;height:62px;background:#fff;" />` : ''}
    <div style="position:absolute;bottom:30px;left:0;width:100%;font-size:9px;color:#6b7280;">Certificate No. ${pdEsc(cert.certificate_number || 'PREVIEW')}</div>
  </div>`;
}

// Quiet layout with a coloured side band and left-aligned text.
function certElegant(template, branding, student, cert, qrDataUrl) {
  const p = certParts(template, branding, student, cert);
  const { t, b, W, H, ink, accent, portrait, sizes, image } = p;
  const band = portrait ? 96 : 150;
  const footer = t.footer_layout === 'minimal' ? '' : `<div style="display:flex;gap:${portrait ? 30 : 60}px;align-items:flex-end;">
    ${certSignLine(p.signature(b.signature_url), 'Head Teacher', ink, portrait ? 160 : 210)}
    ${b.assistant_signature_url ? certSignLine(p.signature(b.assistant_signature_url), 'Assistant Head', ink, portrait ? 160 : 210) : ''}
    ${t.footer_layout === 'signatures-stamp' ? image(b.stamp_url, 'width:80px;height:80px;object-fit:contain;') : ''}
  </div>`;

  return `
  <div style="width:${W}px;height:${H}px;background:#fffdf8;position:relative;box-sizing:border-box;overflow:hidden;font-family:${pdEsc(t.font_family)},serif;color:#2b3044;-webkit-print-color-adjust:exact;print-color-adjust:exact;">
    <div style="position:absolute;left:0;top:0;width:${band}px;height:${H}px;background:${ink};"></div>
    <div style="position:absolute;left:${band}px;top:0;width:10px;height:${H}px;background:${accent};"></div>
    <div style="position:absolute;left:${band + 28}px;top:18px;width:${W - band - 46}px;height:${H - 36}px;border:1px solid ${CERT_GOLD};"></div>
    ${image(b.logo_url, `position:absolute;left:${band / 2 - 36}px;top:44px;width:72px;height:72px;object-fit:contain;background:#fff;border-radius:50%;padding:5px;box-sizing:border-box;`)}
    <div style="position:relative;height:100%;box-sizing:border-box;margin-left:${band + 28}px;padding:${portrait ? '52px 40px 54px' : '48px 56px 46px'};display:flex;flex-direction:column;justify-content:space-between;">
      <div style="font-size:${portrait ? 17 : 19}px;font-weight:700;color:${ink};letter-spacing:2px;text-transform:uppercase;">${pdEsc(p.school)}
        ${b.motto ? `<div style="font-size:11px;font-weight:400;font-style:italic;color:#7a6330;letter-spacing:0;text-transform:none;">${pdEsc(b.motto)}</div>` : ''}</div>
      <div>
        <div style="font-size:${sizes.title + (portrait ? 8 : 18)}px;color:${ink};line-height:1.15;">${pdEsc(p.title)}</div>
        <div style="width:70px;height:4px;background:${accent};margin:12px 0 18px;"></div>
        <div style="font-size:${sizes.body + 1}px;font-style:italic;">This certificate is proudly presented to</div>
        <div style="font-family:${CERT_SCRIPT};font-size:${sizes.name + 18}px;color:${accent};line-height:1.35;">${pdEsc(student.full_name || 'Student Name')}</div>
        <div style="font-size:${sizes.body + 1}px;line-height:1.7;max-width:520px;">${p.wording}</div>
        <div style="font-size:${sizes.body}px;color:#6b7280;margin-top:8px;">${p.issued}</div>
      </div>
      <div>${footer}<div style="font-family:Arial,sans-serif;font-size:9px;color:#6b7280;margin-top:12px;">Certificate No. ${pdEsc(cert.certificate_number || 'PREVIEW')}</div></div>
    </div>
    ${p.photo(`position:absolute;right:48px;top:48px;border:3px solid ${CERT_GOLD};`)}
    ${qrDataUrl ? `<img src="${qrDataUrl}" alt="" style="position:absolute;right:48px;bottom:48px;width:62px;height:62px;background:#fff;" />` : ''}
  </div>`;
}

function certClassic(template, branding, student, cert, qrDataUrl) {
  const t = { ...CERT_TEMPLATE_DEFAULTS, ...template };
  const b = branding || BRANDING_DEFAULTS;
  const sizes = CERT_FONT_SIZES[t.font_size] || CERT_FONT_SIZES.medium;
  const portrait = t.orientation === 'portrait';
  const W = portrait ? 620 : 900, H = portrait ? 900 : 620;
  const accent = pdColor(t.border_color, '#f97316');
  const ink = pdColor(b.secondary_color, '#0f1f3d');
  const align = t.text_align === 'left' ? 'left' : 'center';
  const justify = align === 'left' ? 'flex-start' : 'center';
  const school = previewSchoolName(b);
  const initials = String(school).split(/\s+/).filter(x => /^[A-Za-z0-9]/.test(x)).map(x => x[0]).join('').slice(0, 4).toUpperCase();
  const background = t.background_design === 'gradient'
    ? `background:linear-gradient(135deg,${accent}26 0%,#ffffff 35%,#ffffff 65%,${accent}26 100%);`
    : t.background_design === 'subtle-pattern'
      ? `background-color:#fffdf8;background-image:radial-gradient(${CERT_GOLD}30 1px,transparent 1px);background-size:14px 14px;`
      : 'background:linear-gradient(135deg,#faf2dd 0%,#ffffff 35%,#ffffff 65%,#faf2dd 100%);';

  const watermark = t.watermark_text
    ? `<div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%) rotate(-30deg);font-size:${portrait ? 60 : 80}px;font-weight:700;color:${accent};opacity:${Number(t.watermark_opacity) || 0.08};white-space:nowrap;">${pdEsc(t.watermark_text)}</div>`
    : b.logo_url
      ? `<img src="${pdEsc(b.logo_url)}" crossorigin="anonymous" alt="" style="position:absolute;left:${(W - 300) / 2}px;top:${(H - 300) / 2}px;width:300px;height:300px;object-fit:contain;opacity:.06;" />`
      : '';

  const logo = b.logo_url ? `<img src="${pdEsc(b.logo_url)}" crossorigin="anonymous" alt="" style="width:66px;height:66px;object-fit:contain;" />` : '';
  const name = `<div style="font-size:${portrait ? 20 : 23}px;font-weight:700;color:${ink};letter-spacing:2px;text-transform:uppercase;line-height:1.25;">${pdEsc(school)}</div>
    ${b.motto ? `<div style="font-size:12px;font-style:italic;color:#7a6330;margin-top:2px;">${pdEsc(b.motto)}</div>` : ''}`;
  const header = t.header_layout === 'logo-left'
    ? `<div style="display:flex;align-items:center;gap:14px;justify-content:${justify};">${logo}<div style="text-align:left;">${name}</div></div>`
    : `<div style="text-align:${align};">${logo ? `<div style="margin-bottom:4px;">${logo}</div>` : ''}${name}</div>`;

  // "Certificate of X" and "X Certificate" read as a large word over a subtitle.
  const title = String(t.title || 'Certificate').trim();
  const match = title.match(/^certificate of (.+)$/i) || title.match(/^(.+?) certificate$/i);
  const big = match ? 'Certificate' : title;
  const rule = `<span style="display:inline-block;width:60px;height:1px;background:${CERT_GOLD};vertical-align:middle;"></span>`;
  const heading = `<div style="font-size:${match ? sizes.title + 18 : sizes.title + 6}px;font-weight:700;color:${ink};letter-spacing:${match ? 8 : 3}px;text-transform:uppercase;line-height:1.15;">${pdEsc(big)}</div>
    ${match ? `<div style="font-size:${sizes.body + 2}px;font-weight:700;color:${accent};letter-spacing:5px;text-transform:uppercase;margin-top:4px;">${rule}&nbsp; of ${pdEsc(match[1])} &nbsp;${rule}</div>` : ''}`;

  const photo = (t.show_student_photo && student.photo_url)
    ? `<img src="${pdEsc(student.photo_url)}" alt="" style="position:absolute;top:${portrait ? 62 : 58}px;${t.photo_position === 'right' ? 'right' : 'left'}:62px;width:88px;height:88px;object-fit:cover;border:3px solid ${CERT_GOLD};border-radius:${t.photo_shape === 'circle' ? '50%' : '4px'};" />`
    : '';

  const issued = cert.date_issued ? pdLongDate(cert.date_issued) : pdLongDate();
  const statement = certWording(t, student, cert, school, title)
    // The date has its own line beside the seal unless that place is taken.
    + (t.footer_layout === 'minimal' || b.assistant_signature_url ? `<br />Given on ${issued}.` : '');

  const line = (content, label) => `<div style="width:${portrait ? 170 : 220}px;text-align:center;">
      <div style="height:36px;display:flex;align-items:flex-end;justify-content:center;">${content}</div>
      <div style="border-top:1.5px solid ${ink};padding-top:5px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#4b5468;">${label}</div>
    </div>`;
  const signature = url => url ? `<img src="${pdEsc(url)}" crossorigin="anonymous" alt="" style="max-height:36px;max-width:160px;object-fit:contain;" />` : '';
  const seal = t.footer_layout === 'signatures-stamp' && b.stamp_url
    ? `<img src="${pdEsc(b.stamp_url)}" crossorigin="anonymous" alt="" style="width:90px;height:90px;object-fit:contain;" />`
    : certSeal(initials, ink, accent);
  const second = b.assistant_signature_url
    ? line(signature(b.assistant_signature_url), 'Assistant Head')
    : line(`<span style="font-size:13px;padding-bottom:3px;">${issued}</span>`, 'Date of Issue');
  const footer = t.footer_layout === 'minimal'
    ? `<div style="display:flex;justify-content:center;">${seal}</div>`
    : `<div style="display:flex;justify-content:space-between;align-items:flex-end;">${line(signature(b.signature_url), 'Head Teacher')}${seal}${second}</div>`;

  return `
  <div style="width:${W}px;height:${H}px;${background}position:relative;box-sizing:border-box;overflow:hidden;font-family:${pdEsc(t.font_family)},serif;color:#1c2333;-webkit-print-color-adjust:exact;print-color-adjust:exact;">
    ${watermark}
    ${certFrame(t.border_style, W, H, ink, accent)}
    <div style="position:relative;height:100%;box-sizing:border-box;padding:${portrait ? '64px 58px 56px' : '48px 76px 46px'};display:flex;flex-direction:column;justify-content:space-between;">
      ${header}
      <div style="text-align:${align};">
        ${heading}
        <div style="font-size:${sizes.body + 1}px;font-style:italic;color:#4b5468;margin-top:${portrait ? 38 : 16}px;">This certificate is proudly presented to</div>
        <div style="font-family:${CERT_SCRIPT};font-size:${sizes.name + 16}px;color:${accent};line-height:1.35;padding:0 10px;">${pdEsc(student.full_name || 'Student Name')}</div>
        <div style="width:${portrait ? 360 : 460}px;height:1.5px;background:${CERT_GOLD};margin:0 ${align === 'left' ? '0' : 'auto'} 10px;"></div>
        <div style="font-size:${sizes.body + 1}px;line-height:1.7;color:#333c52;max-width:${portrait ? 450 : 600}px;margin:0 ${align === 'left' ? '0' : 'auto'};">${statement}</div>
      </div>
      <div style="padding:0 ${portrait ? 4 : 26}px;">${footer}</div>
    </div>
    ${photo}
    <div style="position:absolute;bottom:36px;left:0;width:100%;text-align:center;font-family:Arial,sans-serif;font-size:9px;color:#6b7280;">Certificate No. ${pdEsc(cert.certificate_number || 'PREVIEW')}</div>
    ${qrDataUrl ? `<img src="${qrDataUrl}" alt="" style="position:absolute;top:${portrait ? 62 : 58}px;${t.photo_position === 'right' ? 'left' : 'right'}:62px;width:60px;height:60px;background:#fff;" />` : ''}
  </div>`;
}
