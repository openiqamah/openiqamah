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

// The example's date is tomorrow, so that it can be pasted and converted on any day, in any time zone.
const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
$('example').textContent = $('example').textContent.replace(/\d{4}-\d{2}-\d{2}/, tomorrow);

$('file').addEventListener('change', async () => {
  const file = $('file').files?.[0];
  if (!file) return;
  $('csv').value = await file.text();
  // Cleared, so that choosing the same file again, after editing it, reads it again: a browser reports no change
  // when the same file is chosen twice.
  $('file').value = '';
  say(`Read ${file.name}.`);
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
  output = '';
  const timezone = $('timezone').value.trim();
  const website = $('website').value.trim();
  try {
    if (!$('csv').value.trim()) throw new Error('Upload or paste a CSV file first.');
    if (!$('name').value.trim()) throw new Error("Enter the masjid's name.");
    if (!TIMEZONES.has(timezone)) throw new Error('Choose a time zone from the list, such as America/New_York.');
    if (website && !website.startsWith('https://')) throw new Error('Write the website with https://, such as https://masjid.example.');
    const masjid = { name: $('name').value.trim(), timezone };
    if (website) masjid.website = website;
    if ($('address').value.trim()) masjid.address = $('address').value.trim();
    const options = { masjid, dateFormat: $('date-format').value, jumuah: jumuahTimes($('jumuah').value) };
    if ($('future').checked) options.from = dateIn(timezone, new Date());
    const { feed, problems } = fromSalahApi($('csv').value, options);
    $('problems').append(...problems.map((p) => el('li', { 'data-kind': 'csv' }, p)));
    if (!feed.days.length) {
      // No feed is offered: one without dates is not a feed. Were the dates there, but left out as past?
      const past = options.from && fromSalahApi($('csv').value, { ...options, from: undefined }).feed.days.length > 0;
      throw new Error(past
        ? `Every date in the CSV is before today (${options.from}), so there is nothing to publish. Add today and later dates, or untick "Leave out dates before today".`
        : 'No feed was made: no line of the CSV could be used. See below.');
    }
    const text = `${JSON.stringify(feed, null, 2)}\n`;
    const now = new Date();
    const result = checkFeed(text, { now });
    renderReport($('report'), result, text, now);
    $('output').value = text;
    // A feed that apps would reject is shown with the reason, and can't be downloaded or copied.
    $('usable').hidden = !result.accepted;
    $('result').hidden = false;
    if (!result.accepted) {
      return say('Apps would reject this feed, so there is nothing to download. See why below, correct it above, and make the feed again.', true);
    }
    output = text;
    const made = `Made a feed with ${feed.days.length} ${feed.days.length === 1 ? 'date' : 'dates'}.`;
    say(problems.length ? `${made} Some lines could not be used: see below.` : made, problems.length > 0);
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
