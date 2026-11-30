const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../google-apps-script/Code.gs'), 'utf8');
const header = ['Date', 'Hours', 'Player Name', 'Present (1/0)', 'Charge (auto)', 'PAID', 'ReservationId', 'UserId'];
function run(excess) {
  const rows = [
    ['2026-11-30', '', 'Self', 1, 1, 50, 1, 'u1'],
    ['2026-12-01', '', 'Self', 1, 7, 7 + excess, 2, 'u1'],
    ['2026-12-02', '', 'Other', 1, 1, 30, 3, 'u2'],
  ];
  let locked = false;
  const sheet = {
    getDataRange: () => ({getValues: () => [header, ...rows].map(row => [...row])}),
    getLastRow: () => rows.length + 1,
    getRange: (row, col) => ({
      setValue: value => { assert.equal(locked, true); (row === 1 ? header : rows[row - 2])[col - 1] = value; },
      setValues: values => { assert.equal(locked, true); rows.push(...values.map(value => [...value])); },
    }),
  };
  const ctx = vm.createContext({
    LockService: {getScriptLock: () => ({waitLock: () => { assert.equal(locked, false); locked = true; }, releaseLock: () => { assert.equal(locked, true); locked = false; }})},
    SpreadsheetApp: {flush: () => assert.equal(locked, true)},
  });
  vm.runInContext(source, ctx);
  ctx.sheetByName = () => sheet;
  ctx.findReservation_ = () => ({Id: 4, Date: '2026-12-03', Capacity: 8, BaseFee: 10, Fees: []});
  const before = rows.reduce((sum, row) => sum + row[5], 0);
  const result = ctx.signup_({reservationId: 4, players: ['Self']}, {role: 'member', user: {Name: 'Self', UserId: 'u1'}, userId: 'u1'});
  assert.equal(result.ok, true);
  assert.equal(locked, false);
  assert.equal(rows[0][5], 50);
  assert.equal(rows[2][5], 30);
  assert.equal(rows.reduce((sum, row) => sum + row[5], 0), before);
  return {rows, credit: ctx.creditFor_('u1')};
}
let result = run(3);
assert.equal(result.rows[1][5], 7);
assert.equal(result.rows[3][5], 3);
assert.equal(result.credit, 0);
result = run(15);
assert.equal(result.rows[1][5], 12);
assert.equal(result.rows[3][5], 10);
assert.equal(result.credit, 5);
console.log('credits tests passed');
