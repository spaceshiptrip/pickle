const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../google-apps-script/Code.gs'), 'utf8');
const attendanceHeader = ['Date', 'Hours', 'Player Name', 'Present (1/0)', 'Charge (auto)', 'PAID', 'ReservationId', 'UserId'];
const usersHeader = ['UserId', 'Name', 'Active', 'Household', 'Kids'];
const users = [
  ['p1', 'Parent One', 1, 'Family', ' Kid , Other '],
  ['p2', 'Parent Two', 1, 'Family', ''],
  ['inactive', 'Inactive', 0, 'Family', 'Inactive Kid'],
  ['other', 'Other Person', 1, 'Elsewhere', ''],
];
function run(userId, players, fee) {
  const writes = [];
  let locked = false;
  const ctx = vm.createContext({
    LockService: {getScriptLock: () => ({waitLock: () => { assert.equal(locked, false); locked = true; }, releaseLock: () => { assert.equal(locked, true); locked = false; }})},
    SpreadsheetApp: {flush: () => assert.equal(locked, true)},
  });
  vm.runInContext(source, ctx);
  ctx.findReservation_ = () => ({Id: 91, Capacity: 10, BaseFee: fee, Fees: []});
  const attendanceSheet = {getLastRow: () => 1, getRange: () => ({setValues: values => { assert.equal(locked, true); writes.push(...values); }})};
  const usersSheet = {};
  ctx.sheetByName = name => name === ctx.USERS_SHEET_NAME ? usersSheet : attendanceSheet;
  ctx.readTable_ = sheet => sheet === usersSheet ? {header: usersHeader, rows: users} : {header: attendanceHeader, rows: []};
  ctx.normalizePhone_ = () => '';
  ctx.normalizeEmail_ = () => '';
  const user = ctx.findUserById_(userId);
  const result = ctx.signup_({reservationId: 91, players}, {role: 'member', user, userId});
  assert.equal(result.ok, true);
  assert.equal(locked, false);
  return writes.map(row => [row[2], row[4]]);
}
assert.deepEqual(run('p1', ['Parent One', 'kid'], 10), [['Parent One', 10], ['kid', 5]]);
assert.deepEqual(run('p2', ['Parent Two', 'Kid'], 10), [['Parent Two', 10], ['Kid', 5]]);
assert.deepEqual(run('other', ['Other Person', 'Kid'], 10), [['Other Person', 10], ['Kid', 10]]);
assert.deepEqual(run('p1', ['Parent One', 'Kid'], 0), [['Parent One', 0], ['Kid', 0]]);
assert.deepEqual(run('p1', ['Parent One', 'Kid'], 4), [['Parent One', 4], ['Kid', 4]]);
assert.deepEqual(run('p2', ['Parent Two', 'Inactive Kid'], 10), [['Parent Two', 10], ['Inactive Kid', 10]]);
console.log('household rate tests passed');
