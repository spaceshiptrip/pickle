const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../google-apps-script/Code.gs'), 'utf8');
const header = ['Date', 'Hours', 'Player Name', 'Present (1/0)', 'Charge (auto)', 'PAID', 'ReservationId', 'UserId'];
function setup({count = 8, court = 'North', date = '2026-12-01', status = 'reserved', fee = 10} = {}) {
  const rows = Array.from({length: count}, (_, i) => [date, '', `Player ${i}`, 1, i === 1 ? 5 : 10, i === 0 ? 10 : 0, 91, `u${i}`]);
  rows.push(['2026-12-03', '', 'Player 0', 1, 10, 0, 92, 'u0']);
  let locked = false, writes = 0;
  const reservations = [['Id', 'Status', 'Court', 'Date', 'BaseFee'], [91, status, court, date, fee]];
  const attendance = {
    getDataRange: () => ({getValues: () => [header, ...rows].map(row => [...row])}),
    getLastRow: () => rows.length + 1,
    getRange: (row, col) => ({setValue: value => { assert.equal(locked, true); writes++; rows[row - 2][col - 1] = value; }}),
  };
  const ctx = vm.createContext({
    console,
    PropertiesService: {getScriptProperties: () => ({getProperty: () => 'correct'})},
    LockService: {getScriptLock: () => ({waitLock: () => { assert.equal(locked, false); locked = true; }, releaseLock: () => { assert.equal(locked, true); locked = false; }})},
    SpreadsheetApp: {getActive: () => ({getSheetByName: name => name === 'Reservations' ? {getDataRange: () => ({getValues: () => reservations})} : attendance}), flush: () => assert.equal(locked, true)},
    Utilities: {formatDate: () => '2026-12-04'},
    ContentService: {MimeType: {JSON: 'json'}, createTextOutput: value => ({setMimeType: () => value})},
  });
  vm.runInContext(source, ctx);
  const call = extra => JSON.parse(ctx.doPost({postData: {contents: JSON.stringify({action:'botsetcharge', secret:'correct', reservationId:91, ...extra})}}));
  return {rows, call, writes: () => writes};
}
let t = setup();
let r = t.call({});
assert.equal(r.ok, true); assert.equal(r.dryRun, true); assert.equal(r.count, 8); assert.equal(r.changes.length, 7); assert.equal(t.writes(), 0);
r = t.call({apply:true});
assert.deepEqual(r, {ok:true, applied:true, count:8, changed:7});
assert.equal(t.rows[0][4], 7); assert.equal(t.rows[1][4], 5); assert.equal(t.rows[0][5], 7); assert.equal(t.rows[8][5], 3);
const writes = t.writes();
r = t.call({apply:true}); assert.equal(r.changed, 0); assert.equal(t.writes(), writes);
t = setup({count:7}); assert.equal(t.call({apply:true}).error, 'not_full'); assert.equal(t.writes(), 0);
t = setup({court:'Both'}); assert.equal(t.call({apply:true}).error, 'invalid_court'); assert.equal(t.writes(), 0);
t = setup({date:'2026-11-30'}); assert.equal(t.call({apply:true}).error, 'invalid_date'); assert.equal(t.writes(), 0);
t = setup(); assert.equal(t.call({secret:'wrong', apply:true}).error, 'forbidden'); assert.equal(t.writes(), 0);
console.log('botsetcharge tests passed');
