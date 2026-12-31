// Fee collection forecast on the Fees page (Gold).
async function loadFeeForecast() {
  const card = document.getElementById('forecastCard');
  card.style.display = 'none';
  const { data, error } = await sb.rpc('crs_fee_forecast');
  if (error || !data) return;
  const money = v => '₵' + Number(v).toLocaleString('en-GB', { maximumFractionDigits: 0 });
  const figure = (label, value) => `<div><div style="font-size:20px;font-weight:800;color:var(--text-main);">${value}</div><div style="font-size:12px;color:var(--text-muted);">${label}</div></div>`;
  document.getElementById('forecastFigures').innerHTML =
    figure(`still owed by ${Number(data.students_owing)} students`, money(data.outstanding)) +
    figure('collected this month', money(data.this_month)) +
    figure('expected in the next 3 months', data.next_three === null ? '—' : money(data.next_three));
  const top = Math.max(1, ...data.months.map(m => Number(m.amount)));
  document.getElementById('forecastMonths').innerHTML = data.months.map(m => {
    const name = new Date(m.month + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
    return `<div style="display:grid;grid-template-columns:70px 1fr 80px;gap:8px;align-items:center;font-size:12px;color:var(--text-muted);">
      <span>${name}</span><span style="height:8px;border-radius:4px;background:var(--orange);width:${Math.round(Number(m.amount) / top * 100)}%;"></span>
      <span style="text-align:right;">${money(m.amount)}</span></div>`;
  }).join('');
  document.getElementById('forecastNote').textContent = data.next_three === null
    ? 'A forecast needs at least one full month of recorded payments.'
    : `${data.rough ? 'Rough estimate: there is little payment history. ' : ''}Based on average collections of ${money(data.average)} a month, and never more than is owed. School fees arrive unevenly across terms, so treat this as a guide.`;
  card.style.display = 'block';
}
