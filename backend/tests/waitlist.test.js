const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../google-apps-script/Code.gs'), 'utf8');
const header = ['Date', 'Hours', 'Player Name', 'Present (1/0)', 'Charge (auto)', 'PAID', 'ReservationId', 'UserId'];
function setup(date = '2026-12-02', count = 8) {
  const data = [header.slice(), ...Array.from({length: count}, (_, i) => [date, '', `Player ${i}`, 1, 10, 0, '91', `u${i}`])];
  let locked = false;
  const sheet = {getLastRow: () => data.length, getRange: (r, c) => ({
    setValue: v => { assert.ok(locked); data[r-1][c-1] = v; },
    setValues: values => { assert.ok(locked); values.forEach((row, i) => { data[r-1+i] = row.slice(); }); }
  })};
  class FixedDate extends Date { static now() { return new Date('2026-12-01T20:00:00Z').getTime(); } }
  const ctx = vm.createContext({Date: FixedDate, LockService: {getScriptLock: () => ({waitLock: () => { assert.equal(locked, false); locked = true; }, releaseLock: () => { locked = false; }})}, SpreadsheetApp: {flush: () => assert.ok(locked)}, Utilities: {parseDate: s => new Date(s.replace(' ', 'T') + ':00-08:00')}});
  vm.runInContext(source, ctx);
  ctx.findReservation_ = () => ({Id: '91', Date: date, Start: '12:00', Capacity: 8, BaseFee: 10, Fees: []});
  ctx.sheetByName = () => sheet;
  ctx.readTable_ = () => ({header: data[0].slice(), rows: data.slice(1).map(r => r.slice())});
  ctx.findUserById_ = id => ({UserId: id, Name: id, Kids: ['Kid']});
  ctx.findUserByName_ = () => null;
  const credits = []; ctx.applyCreditsSafely_ = id => credits.push(id);
  function signup(name, role = 'member', players = [name]) { return ctx.signup_({reservationId: '91', players}, {role, user: {Name: name, UserId: name, Kids: ['Kid']}, userId: name}); }
  function cancel(row, userId) { return ctx.unrsvp_({reservationId: '91', sheetRow: row}, {role: 'member', userId}); }
  return {data, credits, signup, cancel};
}
let x = setup();
assert.equal(x.signup('New').waitlisted, 1); assert.equal(x.data[9][3], 0); assert.equal(x.data[9][4], 0); assert.equal(x.data[9][8], 'waitlist');
x.cancel(2, 'u0'); assert.equal(x.data[1][8], 'released'); assert.equal(x.data[1][4], 0); assert.equal(x.data[9][3], 1); assert.equal(x.data[9][4], 10); assert.ok(x.credits.includes('u0'));
x = setup(); x.cancel(2, 'u0'); assert.equal(x.data[1][8], 'late'); assert.equal(x.data[1][4], 10); x.signup('New'); assert.equal(x.data[1][8], 'released');
x = setup(); x.cancel(2, 'u0'); x.cancel(3, 'u1'); x.signup('New'); assert.equal(x.data[1][8], 'released'); assert.equal(x.data[2][8], 'late');
x = setup(); x.signup('Parent', 'member', ['Parent', 'Kid']); x.cancel(2, 'u0'); x.cancel(3, 'u1'); assert.equal(x.data[10][4], 5);
x = setup(); x.signup('Extra', 'admin'); assert.equal(x.data[9][3], 1);
x = setup('2026-11-30'); assert.equal(x.signup('New').error, 'full'); x.cancel(2, 'u0'); assert.equal(x.data[1][3], 0); assert.equal(x.data[1][4], 10); assert.equal(x.data[0].includes('Status'), false);
x = setup('2026-12-10'); x.cancel(2, 'u0'); assert.equal(x.data[1][3], 0); assert.equal(x.data[1][4], 10); assert.equal(x.data[1][8] || '', '');
x = setup(); x.signup('New'); x.cancel(10, 'New'); assert.equal(x.data[9][8], '');
console.log('waitlist tests passed');
