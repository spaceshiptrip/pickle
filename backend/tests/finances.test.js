const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../google-apps-script/Code.gs'), 'utf8');
let reads = 0, saved, ttl;
const values = Array.from({length: 14}, (_, i) => [`Month ${i}`, 7, 20, 5, 25, 30, 5, '']);
const ctx = vm.createContext({
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({setMimeType: () => text}) },
  CacheService: { getScriptCache: () => ({get: () => saved, put: (key, value, seconds) => {saved = value; ttl = seconds;}}) },
  SpreadsheetApp: {openById: () => {reads++; return {
    getSheetByName: () => ({getRange: () => ({getDisplayValues: () => [['Summary', '', '']]})}),
    getSheets: () => [{getName: () => 'Dec 2025 onward', getRange: () => ({getValues: () => values, getDisplayValues: () => values.map(row => row.map(String))})}],
  };}},
});
vm.runInContext(source, ctx);
ctx.findSession_ = id => ['admin', 'memberplus', 'member', 'guest', '5', '3'].includes(id) ? {UserId: id, ExpiresAtMs: Date.now() + 10000} : null;
ctx.findUserById_ = id => ({Active: true, Role: id === '5' ? 'member' : id === '3' ? 'guest' : id, UserId: id});
const call = sessionId => JSON.parse(ctx.doGet({parameter: {action: 'finances', sessionId}}));
assert.equal(call('member').error, 'forbidden');
assert.equal(call('guest').error, 'forbidden');
assert.equal(call('').error, 'forbidden');
assert.equal(reads, 0);
const result = call('admin');
assert.equal(result.ok, true);
assert.equal(result.summary[0][0], 'Summary');
assert.equal(result.months[0][4], 25);
assert.equal(ttl, 600);
assert.equal(call('admin').ok, true);
assert.equal(call('5').ok, true);
assert.equal(call('3').ok, true);
assert.equal(reads, 1);
assert.equal(call('memberplus').ok, true);
console.log('finances tests passed');
