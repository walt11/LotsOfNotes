// The Mac and mobile apps each hold the full themes. Check that they agree and stay readable.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'app/writing-settings.css'), 'utf8');
const swift = fs.readFileSync(path.join(root, 'ios/LotsOfNotes/App/MobileTheme.swift'), 'utf8');
const settings = fs.readFileSync(path.join(root, 'app/writing-settings.js'), 'utf8');
const accents = fs.readFileSync(path.join(root, 'ios/LotsOfNotes/App/LotsOfNotesApp.swift'), 'utf8');

const roles = swift.match(/enum Role: Int, CaseIterable \{ case ([^}]+)\}/)[1].split(',').map(role => role.trim());
const full = [...settings.match(/full = \[([^\]]+)\]/)[1].matchAll(/'(\w+)'/g)].map(match => match[1]);
const mobile = [...swift.match(/static let names = \[([^\]]+)\]/)[1].matchAll(/"(\w+)"/g)].map(match => match[1].toLowerCase());
assert.deepEqual(mobile, full, 'both apps offer the same full themes');

const channels = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
const luminance = color => color.map(value => value / 255)
  .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
const contrast = (a, b) => {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + .05) / (dark + .05);
};
const mix = (a, b, share) => a.map((value, index) => value * (1 - share) + b[index] * share);

for (const name of full) {
  const title = name[0].toUpperCase() + name.slice(1);
  const rule = css.match(new RegExp(`#lots-app\\[data-theme="${name}"\\] \\{([^}]+)\\}`))[1];
  const entry = swift.match(new RegExp(`"${title}": \\.init\\([^[]+\\[([^\\]]+)\\][^[]+\\[([^\\]]+)\\]`));
  const accent = accents.match(new RegExp(`case "${title}": palette = \\(0x(\\w+), 0x(\\w+)`));
  for (const [index, mode] of ['light', 'dark'].entries()) {
    const native = entry[index + 1].split(',').map(value => value.trim().replace('0x', '#').toLowerCase());
    assert.equal(native.length, roles.length, `${name} ${mode} has every color`);
    const colors = {};
    roles.forEach((role, at) => {
      const pair = rule.match(new RegExp(`--${role}:light-dark\\((#\\w{6}),(#\\w{6})\\)`));
      assert.equal(native[at], pair[index + 1], `${name} ${mode} ${role} matches on both apps`);
      colors[role] = channels(native[at]);
    });
    assert.equal('#' + accent[index + 1].toLowerCase(), native[roles.indexOf('accent')], `${name} ${mode} accent`);
    const surfaces = {
      paper:colors.paper, list:colors.list, rail:colors.rail, header:colors.header,
      'selected note':mix(colors.list, colors.accent, .16), 'selected sidebar row':mix(colors.rail, colors.accent, .13)
    };
    for (const [surface, color] of Object.entries(surfaces)) for (const text of ['ink', 'dim', 'accent']) {
      const ratio = contrast(colors[text], color);
      assert(ratio >= 4.5, `${name} ${mode}: ${text} on ${surface} is only ${ratio.toFixed(2)}`);
    }
  }
}
console.log(`PASS: ${full.join(', ')} match on both apps and keep 4.5:1 text contrast in light and dark.`);

// Existing preference keys must still select the same workspace on both platforms.
const writer = fs.readFileSync(path.join(root, 'app/editor.css'), 'utf8');
const phone = fs.readFileSync(path.join(root, 'ios/LotsOfNotes/Editor/PhoneWriter.js'), 'utf8');
assert.match(phone, /host\.dataset\.theme\s*=.*values\.theme.*toLowerCase/);
const labels = new Set();
for (const key of full) {
  const name = key[0].toUpperCase() + key.slice(1);
  const label = settings.match(new RegExp(key + ":'([^']+)'"))?.[1];
  assert(label && label !== name && !labels.has(label));
  labels.add(label);
  assert(swift.includes('"' + name + '": "' + label + '"'));
  const selector = '#lots-app[data-theme="' + key + '"]';
  assert(css.split(selector).some(rule => rule.split('{')[0].includes('.ln-row')));
  assert(writer.includes(selector + ' .lon-heading'));
  assert(writer.includes(selector + ' .lon-tools button'));
}
// Without this, rows in a short pane shrink and draw over each other once a library fills it.
for (const key of ['teal', 'rose']) {
  const grid = css.split('#lots-app[data-theme="' + key + '"]')
    .find(rule => rule.includes('.ln-results') && rule.includes('repeat(auto-fill'));
  assert(grid?.includes('grid-auto-rows:max-content'), key + ' rows may overlap');
}
console.log('PASS: workspace names, note lists, headings and tools are connected.');
