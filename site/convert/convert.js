// The CSV to feed page. Conversion and checking run here, in the browser, with the reference implementation.

import { checkFeed, dateIn, fromSalahApi, TIMEZONES } from '/lib/openiqamah/index.js';
import { el, renderReport } from '/assets/report.js';

const $ = (id) => document.getElementById(id);
let output = '';

function say(message, isError = false) {
  $('status').textContent = message;
  $('status').className = isError ? 'error' : '';
}

$('timezones').append(...[...TIMEZONES].sort().map((zone) => el('option', { value: zone })));
const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
if (TIMEZONES.has(browserZone)) $('timezone').value = browserZone;

$('file').addEventListener('change', async () => {
  const file = $('file').files?.[0];
  if (file) $('csv').value = await file.text();
});

function jumuahTimes(text) {
  const entries = [];
  for (const part of text.split(/[\s,]+/).filter(Boolean)) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(part);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`Jumu'ah time "${part}" is not a time such as 13:15.`);
    entries.push({ khutbah: `${m[1].padStart(2, '0')}:${m[2]}` });
  }
  return entries;
}

function convert() {
  $('result').hidden = true;
  $('problems').replaceChildren();
  const timezone = $('timezone').value.trim();
  try {
    if (!$('csv').value.trim()) throw new Error('Upload or paste a CSV file first.');
    if (!$('name').value.trim()) throw new Error("Enter the masjid's name.");
    if (!TIMEZONES.has(timezone)) throw new Error('Choose a time zone from the list, such as America/New_York.');
    const masjid = { name: $('name').value.trim(), timezone };
    if ($('website').value.trim()) masjid.website = $('website').value.trim();
    if ($('address').value.trim()) masjid.address = $('address').value.trim();
    const options = { masjid, dateFormat: $('date-format').value, jumuah: jumuahTimes($('jumuah').value) };
    if ($('future').checked) options.from = dateIn(timezone, new Date());
    const { feed, problems } = fromSalahApi($('csv').value, options);
    $('problems').append(...problems.map((p) => el('li', { 'data-kind': 'csv' }, p)));
    output = `${JSON.stringify(feed, null, 2)}\n`;
    $('output').value = output;
    const now = new Date();
    renderReport($('report'), checkFeed(output, { now }), output, now);
    $('result').hidden = false;
    say(problems.length
      ? `Made a feed with ${feed.days.length} dates. Some lines could not be used: see below.`
      : `Made a feed with ${feed.days.length} dates.`, problems.length > 0);
  } catch (e) {
    say(e.message, true);
  }
}

$('convert').addEventListener('click', convert);

$('download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([output], { type: 'application/json' }));
  el('a', { href: url, download: 'iqamah.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});

$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(output);
    say('Copied.');
  } catch {
    $('output').select();
    say('Select the text below and copy it.');
  }
});
