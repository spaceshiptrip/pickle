const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../google-apps-script/Code.gs'), 'utf8');
const attendance = [
  ['Date', 'Player Name', 'UserId', 'Present (1/0)', 'Status', 'Charge (auto)', 'PAID', 'ReservationId'],
  ['2026-11-20', 'Self', 'u1', 0, 'late', 10, 2, 'late'],
  ['2026-11-21', 'Self', 'u1', 0, 'released', 10, 0, 'released'],
  ['2026-11-22', 'Self', 'u1', 0, 'waitlist', 10, 0, 'waitlist'],
  ['2026-11-23', 'Self', 'u1', 1, '', 10, 10, 'played'],
];
const reservations = [['Id', 'Start', 'End'], ['late', '18:00', '20:00'], ['played', '18:00', '20:00']];
const ctx = vm.createContext({Session: {getScriptTimeZone: () => 'UTC'}});
vm.runInContext(source, ctx);
ctx.getSheet_ = name => ({getDataRange: () => ({getValues: () => name === ctx.ATTENDANCE_SHEET_NAME ? attendance : reservations})});
ctx.reservationStatusById_ = () => ({});
ctx.parseYmd_ = value => new Date(value + 'T00:00:00Z');
ctx.parseSheetDate_ = value => new Date(value + 'T00:00:00Z');
ctx.formatYmd_ = value => value.toISOString().slice(0, 10);
const result = ctx.reportSummary_({UserId: 'u1', Name: 'Self'}, {from: '2026-11-01', to: '2026-11-30'});
assert.equal(result.totals.plays, 1);
assert.equal(result.totals.charges, 20);
assert.equal(result.totals.paid, 12);
assert.equal(result.totals.balance, 8);
assert.equal(result.byReservation.length, 2);
const late = result.byReservation.find(item => item.reservationId === 'late');
assert.equal(late.lateCancel, true);
assert.equal(late.rows[0].lateCancel, true);
assert.equal(late.balance, 8);
assert.equal(result.byReservation.find(item => item.reservationId === 'played').lateCancel, false);
console.log('late cancellation report tests passed');
