/* Minimal Apps Script backend for Reservations + Attendance + Fees + Basic Auth.
   Persistence: Google Sheets. Frontend: static GitHub Pages. */

var ATTENDANCE_SHEET_NAME = "Attendance";
var RESERVATIONS_SHEET_NAME = "Reservations";
var FEES_SHEET_NAME = "Fees";
var APPROVALS_SHEET_NAME = "Approvals";

var FINANCE_SHEET_ID = "1d56Wqm1-ZWBEtewTHf7YqpDQXy5M10Uqvtl5Q_2mC-I";
var FINANCE_MIN_ROLE = "memberplus";
var FINANCE_REVIEWERS = ["5", "3"];

var DEFAULT_HOURS = 2;

// New auth-related sheets
var USERS_SHEET_NAME = "Users";
var AUTHTOKENS_SHEET_NAME = "AuthTokens";
var SESSIONS_SHEET_NAME = "Sessions";

// Magic link settings
var MAGIC_LINK_TTL_MIN = 15; // minutes
var APP_PUBLIC_BASE_URL = "https://pickle.nadabarkada.com"; // used in the email link

// Session settings
var SESSION_TTL_DAYS = 30;

// Secret salt used for PIN hashing. Set once using setPinSalt_() (see helper at bottom).
var PIN_SALT_PROPERTY_KEY = "PIN_SALT_V1";

function doGet(e) {
  var action = getAction_(e, null);

  if (action === "finances") {
    var financeCtx;
    try { financeCtx = requireAuth_(e, null); }
    catch (err) { return json_({ ok: false, error: "forbidden" }); }
    if (!canSeeFinances_(financeCtx)) {
      return json_({ ok: false, error: "forbidden" });
    }
    return json_(finances_());
  }

  // Existing GET actions
  if (action === "listreservations") {
    var ctx = requireAuth_(e, null);
    // allow all roles
    requireRole_(ctx, ["admin", "memberplus", "member", "guest"]);
    return json_(listReservations(ctx));
  }

  if (action === "listattendance") {
    var ctx2 = requireAuth_(e, null);
    requireRole_(ctx2, ["admin", "memberplus", "member", "guest"]);
    return json_(listAttendance_(e, ctx2));
  }

  // Optional: allow token consumption via GET link
  // /exec?action=auth.consumetoken&token=...
  if (action === "auth.consumetoken") {
    try {
      var token =
        e && e.parameter && e.parameter.token ? String(e.parameter.token) : "";
      var data = auth_consumeToken_({ token: token });
      return json_({ ok: true, session: data.session });
    } catch (err) {
      return json_({ ok: false, error: String(err) }, 400);
    }
  }

  if (action === "listvenmoreview") {
    var ctxVenmo = requireAuth_(e, null);
    requireRole_(ctxVenmo, ["admin"]);
    return json_({ ok: true, reviews: listVenmoReview_() });
  }

  if (action === "listapprovals") {
    var ctx4 = requireAuth_(e, null);
    requireRole_(ctx4, ["admin"]);
    return json_(listApprovals_());
  }

  if (action === "listusers") {
    var ctxUsers = requireAuth_(e, null);
    requireRole_(ctxUsers, ["admin", "memberplus"]); // <-- guests/basic members don't need the full roster
    return json_(listUsers_(ctxUsers));
  }

  if (action === "listgroups") {
    var ctxG = requireAuth_(e, null);
    requireRole_(ctxG, ["admin"]); // admin-only
    return json_(listGroups_());
  }

  if (action === "reportsummary") {
    var ctxR = requireAuth_(e, null);
    requireRole_(ctxR, ["admin", "memberplus", "member", "guest"]);
    return json_(reportSummary_(ctxR.user, e.parameter || {}));
  }

  if (action === "adminreport") {
    var ctxA = requireAuth_(e, null);
    requireRole_(ctxA, ["admin"]);
    return json_(adminReport_(ctxA, e.parameter || {}));
  }

  return json_({ ok: false, error: "unknown_action" }, 400);
}

function finances_() {
  var cache = CacheService.getScriptCache();
  var cached = cache.get("finances_v2");
  if (cached) return JSON.parse(cached);
  var book = SpreadsheetApp.openById(FINANCE_SHEET_ID);
  var summary = book.getSheetByName("Summary").getRange("A1:C38").getDisplayValues();
  var sheet = book.getSheets().filter(function (tab) {
    return /^(Dec 2025|All months)/i.test(tab.getName());
  })[0];
  if (!sheet) throw new Error("finance_months_sheet_missing");
  var range = sheet.getRange(3, 1, 14, 8);
  var display = range.getDisplayValues();
  var months = range.getValues().map(function (row, i) {
    return row.map(function (value, j) {
      return typeof value === "number" ? value : display[i][j];
    });
  });
  var result = { ok: true, summary: summary, months: months };
  cache.put("finances_v2", JSON.stringify(result), 600);
  return result;
}

function doPost(e) {
  var payload = parseBody_(e);
  var action = getAction_(e, payload);

  if (action === "botaddreservation") return json_(botAddReservation_(payload));
  if (action === "botfeed") return json_(botFeed_(payload));
  if (action === "botroster") return json_(botRoster_(payload));
  if (action === "botemail") return json_(botEmail_(payload));
  if (action === "botsetcourt") return json_(botSetCourt_(payload));
  if (action === "botsetcharge") return json_(botSetCharge_(payload));

  // Existing POST actions
  if (action === "signup") {
    var ctxSignup = requireAuth_(e, payload);
    requireRole_(ctxSignup, ["admin", "memberplus", "member", "guest"]);
    return json_(signup_(payload, ctxSignup));
  }

  if (action === "unrsvp") {
    var ctxUnrsvp = requireAuth_(e, payload);
    requireRole_(ctxUnrsvp, ["admin", "memberplus", "member", "guest"]);
    return json_(unrsvp_(payload, ctxUnrsvp));
  }

  if (action === "cancelrsvp") {
    var ctxCancel = requireAuth_(e, payload);
    requireRole_(ctxCancel, ["admin", "memberplus", "member", "guest"]);
    return json_(unrsvp_(payload, ctxCancel));
  }

  if (action === "markpaid") {
    var ctx = requireAuth_(e, payload);
    requireRole_(ctx, ["admin"]);
    return json_(markPaid_(payload));
  }

  if (action === "upsertreservation") {
    var ctx2 = requireAuth_(e, payload);
    requireRole_(ctx2, ["admin", "memberplus"]);

    // If MemberPLUS, force status to 'proposed' to prevent unauthorized confirmed reservations
    if (ctx2.role === "memberplus") {
      payload.Status = "proposed";
    }

    return json_(upsertReservation_(payload));
  }

  if (action === "addfee") {
    var ctx3 = requireAuth_(e, payload);
    requireRole_(ctx3, ["admin"]);
    return json_(addFee_(payload));
  }

  if (action === "resolvevenmo") {
    var ctxVenmo = requireAuth_(e, payload);
    requireRole_(ctxVenmo, ["admin"]);
    return json_(resolveVenmo_(payload));
  }

  if (action === "approveguest") {
    var ctx5 = requireAuth_(e, payload);
    requireRole_(ctx5, ["admin"]);
    return json_(approveGuest_(payload));
  }

  if (action === "auth.updatelogin") {
    var ctxSet = requireAuth_(e, payload);
    return json_(auth_updateLogin_(payload, ctxSet));
  }
  if (action === "auth.updatepin") {
    var ctxPin = requireAuth_(e, payload);
    return json_(auth_updatePin_(payload, ctxPin));
  }

  // New auth actions (recommended to call with JSON {action:"auth.loginWithPin", ...})
  if (action === "auth.loginwithpin") return json_(auth_loginWithPin_(payload));
  if (action === "auth.requestmagiclink")
    return json_(auth_requestMagicLink_(payload));
  if (action === "auth.consumetoken") return json_(auth_consumeToken_(payload));
  if (action === "auth.logout") return json_(auth_logout_(payload));
  if (action === "auth.whoami") return json_(auth_whoami_(payload));

  return json_({ ok: false, error: "unknown_action" }, 400);
}

/** -------- Settings helpers -------- */
function updateUserField_(userId, colName, value) {
  var sh = sheetByName(USERS_SHEET_NAME);
  var t = readTable_(sh);
  var idx = headerIndexMap_(t.header);

  if (idx["UserId"] === undefined) throw new Error("Users missing UserId");
  if (idx[colName] === undefined) throw new Error("Users missing " + colName);

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    if (String(r[idx["UserId"]]) === String(userId)) {
      sh.getRange(i + 2, idx[colName] + 1).setValue(value);
      return true;
    }
  }
  return false;
}

function auth_updateLogin_(payload, ctx) {
  var newLogin = String(payload.newLogin || "").trim();
  if (!newLogin) return { ok: false, error: "bad_request" };

  var h = hashLoginId_(newLogin);
  if (!h) return { ok: false, error: "invalid_login_format" };

  if (isLoginHashTaken_(h, ctx.userId))
    return { ok: false, error: "login_taken" };

  updateUserField_(ctx.userId, "LoginHash", h);
  return { ok: true };
}

function auth_updatePin_(payload, ctx) {
  var oldPin = String(payload.oldPin || "").trim();
  var newPin = String(payload.newPin || "").trim();
  if (!oldPin || !newPin) return { ok: false, error: "bad_request" };

  // verify old pin
  if (!verifyPin_(oldPin, ctx.user.PinHash))
    return { ok: false, error: "invalid_old_pin" };

  var salt = getPinSalt_();
  var newHash = sha256Hex_(salt + ":" + newPin);
  updateUserField_(ctx.userId, "PinHash", newHash);
  return { ok: true };
}

/** -------- Request helpers -------- */

function requireAuth_(e, payload) {
  var sid = "";

  // allow sessionId from query string for GETs
  if (e && e.parameter && e.parameter.sessionId)
    sid = String(e.parameter.sessionId).trim();

  // allow sessionId in JSON body for POSTs
  if (!sid && payload && payload.sessionId)
    sid = String(payload.sessionId).trim();

  if (!sid) throw new Error("auth_required");

  var sess = findSession_(sid);
  if (!sess) throw new Error("invalid_session");
  if (sess.ExpiresAtMs < Date.now()) throw new Error("session_expired");

  var user = findUserById_(sess.UserId);
  if (!user || !user.Active) throw new Error("invalid_user");

  return {
    sessionId: sid,
    user: user,
    role: String(user.Role || "guest")
      .toLowerCase()
      .trim(),
    userId: String(user.UserId).trim(),
  };
}

function requireRole_(ctx, allowed) {
  if (!ctx || !ctx.role) throw new Error("auth_required");
  if (allowed.indexOf(ctx.role) === -1) throw new Error("forbidden");
}

function roleRank_(role) {
  role = String(role || "guest").toLowerCase();
  if (role === "admin") return 4;
  if (role === "memberplus") return 3;
  if (role === "member") return 2;
  return 1; // guest
}

function canSeeFinances_(ctx) {
  return roleRank_(ctx.role) >= roleRank_(FINANCE_MIN_ROLE) ||
    FINANCE_REVIEWERS.indexOf(String(ctx.userId)) !== -1;
}

function visibilityRank_(vis) {
  vis = String(vis || "member").toLowerCase();
  if (vis === "admin") return 4;
  if (vis === "memberplus") return 3;
  if (vis === "member") return 2;
  return 1; // guest
}

function parseUserIdCsv_(s) {
  return String(s || "")
    .split(",")
    .map(function (x) {
      return String(x).trim();
    })
    .filter(Boolean);
}

function parseGroupCsv_(s) {
  return String(s || "")
    .split(",")
    .map(function (x) {
      return String(x).trim();
    })
    .filter(Boolean);
}

function canSeeReservation_(ctx, resObj) {
  // Admin sees all
  if (ctx && String(ctx.role).toLowerCase() === "admin") return true;

  var userRank = roleRank_(ctx && ctx.role);
  var reqRank = visibilityRank_(resObj && resObj.Visibility);

  // role-based visibility
  if (userRank >= reqRank) return true;

  // allowlist visibility (optional)
  var uid = ctx && ctx.userId ? String(ctx.userId) : "";
  if (!uid) return false;

  var allow = parseUserIdCsv_(resObj && resObj.VisibleToUserIds);
  if (allow.indexOf(uid) !== -1) return true;

  // NEW: group-based allowlist (optional)
  var userGroup =
    ctx && ctx.user && ctx.user.Group
      ? String(ctx.user.Group).trim().toLowerCase()
      : "";
  if (!userGroup) return false;

  var groups = parseGroupCsv_(resObj && resObj.VisibleToGroups).map(
    function (g) {
      return String(g).trim().toLowerCase();
    },
  );

  return groups.indexOf(userGroup) !== -1;
}

function reservationStatusMap_() {
  var rt = readTable_(sheetByName(RESERVATIONS_SHEET_NAME));
  var idx = headerIndexMap_(rt.header);
  var out = {};
  if (idx["Id"] === undefined) return out;

  var statusCol = idx["Status"];
  for (var i = 0; i < rt.rows.length; i++) {
    var r = rt.rows[i];
    var id = String(r[idx["Id"]]);
    var st =
      statusCol !== undefined
        ? String(r[statusCol] || "")
            .toLowerCase()
            .trim()
        : "";
    out[id] = st || "reserved";
  }
  return out;
}

function parseLocalDateTime_(dateStr, timeStr) {
  var parts = String(dateStr).split("-"); // yyyy-mm-dd
  var t = String(timeStr).split(":"); // HH:mm
  return new Date(
    Number(parts[0]),
    Number(parts[1]) - 1,
    Number(parts[2]),
    Number(t[0]),
    Number(t[1] || 0),
    0,
    0,
  );
}

function parseBody_(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) return {};
    return JSON.parse(e.postData.contents);
  } catch (err) {
    return {};
  }
}

function getAction_(e, payload) {
  // Support current approach: ?action=signup
  var a =
    e && e.parameter && e.parameter.action ? String(e.parameter.action) : "";

  // Also support JSON body: { action: "auth.loginWithPin" }
  if (!a && payload && payload.action) a = String(payload.action);

  return (a || "").trim().toLowerCase();
}

/** -------- Sheets helpers -------- */
function sheetByName(name) {
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error("Missing sheet: " + name);
  return sh;
}

function headerIndexMap_(rowValues) {
  var map = {};
  for (var i = 0; i < rowValues.length; i++) {
    map[String(rowValues[i]).trim()] = i;
  }
  return map;
}

function readTable_(sheet) {
  var rng = sheet.getDataRange();
  var values = rng.getValues();
  if (values.length < 1) return { header: [], rows: [] };
  var header = values[0];
  var rows =
    values.length < 2
      ? []
      : values.slice(1).filter(function (r) {
          return r.join("").trim() !== "";
        });
  return { header: header, rows: rows };
}

function createApprovalRequest_(email, name) {
  var sh = sheetByName(APPROVALS_SHEET_NAME);
  var t = readTable_(sh);
  if (!t.header || t.header.length === 0)
    throw new Error("Approvals sheet missing header");

  var requestId = Utilities.getUuid().replace(/-/g, "");
  var now = new Date();

  var rowObj = {};
  t.header.forEach(function (h) {
    rowObj[h] = "";
  });

  rowObj["RequestId"] = requestId;
  rowObj["Email"] = email;
  rowObj["Name"] = name || "";
  rowObj["Status"] = "pending";
  rowObj["CreatedAt"] = now;

  sh.appendRow(
    t.header.map(function (h) {
      return rowObj[h];
    }),
  );
  return requestId;
}

function findPendingApprovalByEmail_(email) {
  var sh = sheetByName(APPROVALS_SHEET_NAME);
  var t = readTable_(sh);
  var idx = headerIndexMap_(t.header);

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    var em = normalizeEmail_(r[idx["Email"]]);
    var status = String(r[idx["Status"]] || "").toLowerCase();
    if (em === email && status === "pending") return true;
  }
  return false;
}

function upsertRowById_(sheet, idColName, rowObj) {
  var t = readTable_(sheet);
  var idx = headerIndexMap_(t.header);
  if (!(idColName in idx)) throw new Error("Missing ID column: " + idColName);
  var idCol = idx[idColName];

  var foundRowIndex = -1; // 0-based in rows[]
  for (var i = 0; i < t.rows.length; i++) {
    if (String(t.rows[i][idCol]) === String(rowObj[idColName])) {
      foundRowIndex = i;
      break;
    }
  }

  var arr = t.header.map(function (h) {
    return rowObj[h] === undefined ? "" : rowObj[h];
  });

  if (foundRowIndex >= 0) {
    sheet.getRange(foundRowIndex + 2, 1, 1, arr.length).setValues([arr]);
    return rowObj;
  }

  sheet.appendRow(arr);
  return rowObj;
}

function nextReservationId_() {
  var sh = sheetByName(RESERVATIONS_SHEET_NAME);
  var t = readTable_(sh);
  var idx = headerIndexMap_(t.header);
  var idCol = idx["Id"];
  var maxId = 0;
  for (var i = 0; i < t.rows.length; i++) {
    var v = Number(t.rows[i][idCol]);
    if (!isNaN(v) && v > maxId) maxId = v;
  }
  return String(maxId + 1);
}

function botAddReservation_(p) {
  var secret = PropertiesService.getScriptProperties().getProperty("BOT_SHARED_SECRET");
  if (!secret || p.secret !== secret) return { ok: false, error: "forbidden" };
  if (typeof p.Date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.Date) ||
      typeof p.Start !== "string" || !/^\d{2}:\d{2}$/.test(p.Start) ||
      typeof p.End !== "string" || !/^\d{2}:\d{2}$/.test(p.End) ||
      ["North", "South", "Both"].indexOf(p.Court) < 0)
    return { ok: false, error: "bad_request" };

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sheet = getSheet_(RESERVATIONS_SHEET_NAME);
    var table = readTable_(sheet);
    var idx = headerIndexMap_(table.header);
    var latest = null;
    var highestId = -Infinity;
    for (var i = 0; i < table.rows.length; i++) {
      var row = table.rows[i];
      var court = String(row[idx.Court] || "").trim().toLowerCase();
      var status = String(row[idx.Status] || "").trim().toLowerCase();
      if (status === "canceled") continue;
      var start = row[idx.Start];
      start = start instanceof Date
        ? Utilities.formatDate(start, Session.getScriptTimeZone(), "HH:mm")
        : String(start).trim().replace(/^(\d):/, "0$1:");
      if (formatYmdFromAny_(row[idx.Date]) === p.Date && start === p.Start &&
          court === p.Court.toLowerCase())
        return { ok: true, duplicate: true, id: row[idx.Id] };
      var idText = String(row[idx.Id]).trim();
      var id = Number(idText);
      if (court === "both" && idText !== "" && isFinite(id) && id > highestId) {
        highestId = id;
        latest = row;
      }
    }
    var both = p.Court === "Both";
    var newId = nextReservationId_();
    upsertRowById_(sheet, "Id", {
      Id: newId, Date: p.Date, Start: p.Start, End: p.End, Court: p.Court,
      Capacity: both ? 14 : 8, BaseFee: 10, Status: "reserved",
      Visibility: both ? normalizeVisibility_(latest ? latest[idx.Visibility] : "member") : "memberplus",
      VisibleToUserIds: both && latest ? latest[idx.VisibleToUserIds] : "",
      VisibleToGroups: both && latest ? latest[idx.VisibleToGroups] : ""
    });
    return { ok: true, duplicate: false, id: newId };
  } finally {
    lock.releaseLock();
  }
}


function botSetCharge_(p) {
  try {
    var secret = PropertiesService.getScriptProperties().getProperty("BOT_SHARED_SECRET");
    if (!secret || !p || p.secret !== secret) return { ok: false, error: "forbidden" };
    if (p.reservationId === undefined || p.reservationId === null || String(p.reservationId).trim() === "")
      return { ok: false, error: "bad_request" };
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    var result, users = [];
    try {
      var reservations = getSheet_(RESERVATIONS_SHEET_NAME).getDataRange().getValues();
      var ri = headerIndexMap_(reservations[0] || []);
      if (["Id", "Status", "Court", "Date", "BaseFee"].some(function (key) { return !(key in ri); }))
        throw new Error("Reservations sheet missing required columns");
      var reservation = null;
      for (var i = 1; i < reservations.length; i++) {
        if (String(reservations[i][ri.Id]).trim() === String(p.reservationId).trim()) { reservation = reservations[i]; break; }
      }
      if (!reservation) return { ok: false, error: "unknown_reservation" };
      if (String(reservation[ri.Status]).trim().toLowerCase() !== "reserved") return { ok: false, error: "not_reserved" };
      if (["North", "South"].indexOf(String(reservation[ri.Court]).trim()) < 0) return { ok: false, error: "invalid_court" };
      var date = formatYmdFromAny_(reservation[ri.Date]);
      var today = Utilities.formatDate(new Date(), "America/Los_Angeles", "yyyy-MM-dd");
      if (!date || date < "2026-12-01" || date >= today) return { ok: false, error: "invalid_date" };
      if (Number(reservation[ri.BaseFee]) !== 10) return { ok: false, error: "invalid_base_fee" };
      var sheet = getSheet_(ATTENDANCE_SHEET_NAME);
      var values = sheet.getDataRange().getValues();
      var idx = headerIndexMap_(values[0] || []);
      var charge = idx["Charge (auto)"] !== undefined ? idx["Charge (auto)"] : idx.Charge;
      if ([idx.ReservationId, idx.UserId, idx["Present (1/0)"], charge].some(function (v) { return v === undefined; }))
        throw new Error("Attendance sheet missing required columns");
      var count = 0, changes = [];
      for (var j = 1; j < values.length; j++) {
        var row = values[j];
        if (String(row[idx.ReservationId]).trim() !== String(p.reservationId).trim() || Number(row[idx["Present (1/0)"]]) !== 1) continue;
        count++;
        if (Number(row[charge]) === 10) changes.push({ sheetRow: j + 1, userId: row[idx.UserId], from: 10, to: 7 });
      }
      if (count < 8) return { ok: false, error: "not_full" };
      if (p.apply !== true) return { ok: true, dryRun: true, count: count, changes: changes };
      changes.forEach(function (change) {
        sheet.getRange(change.sheetRow, charge + 1).setValue(7);
        if (change.userId && users.indexOf(String(change.userId)) < 0) users.push(String(change.userId));
      });
      SpreadsheetApp.flush();
      result = { ok: true, applied: true, count: count, changed: changes.length };
    } finally {
      lock.releaseLock();
    }
    users.forEach(function (userId) {
      try { applyCredits_(userId); } catch (err) { console.error("Credit application failed: " + err); }
    });
    return result;
  } catch (err) {
    console.error("botsetcharge failed: " + err);
    return { ok: false, error: "internal_error" };
  }
}

function botSetCourt_(p) {
  var secret = PropertiesService.getScriptProperties().getProperty("BOT_SHARED_SECRET");
  if (!secret || p.secret !== secret) return { ok: false, error: "forbidden" };
  if ((p.remove !== "north" && p.remove !== "south") ||
      p.reservationId === undefined || p.reservationId === null || String(p.reservationId).trim() === "")
    return { ok: false, error: "bad_request" };

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sheet = getSheet_(RESERVATIONS_SHEET_NAME);
    var values = sheet.getDataRange().getValues();
    var idx = headerIndexMap_(values[0] || []);
    if (["Id", "Court", "Capacity", "Status"].some(function (key) { return !(key in idx); }))
      throw new Error("Reservations sheet missing required columns");
    for (var i = 1; i < values.length; i++) {
      var row = values[i];
      if (String(row[idx.Id]).trim() !== String(p.reservationId).trim()) continue;
      var court = String(row[idx.Court] || "").trim();
      var status = String(row[idx.Status] || "").trim();
      var capacity = row[idx.Capacity];
      if (status.toLowerCase() !== "reserved") return { ok: false, error: "not_reserved" };
      if (court === "Both") {
        court = p.remove === "south" ? "North" : "South";
        capacity = 8;
        sheet.getRange(i + 1, idx.Court + 1).setValue(court);
        sheet.getRange(i + 1, idx.Capacity + 1).setValue(capacity);
      } else if ((court === "North" && p.remove === "north") ||
                 (court === "South" && p.remove === "south")) {
        status = "canceled";
        sheet.getRange(i + 1, idx.Status + 1).setValue(status);
      } else {
        return { ok: false, error: "court_not_available" };
      }
      return { ok: true, reservationId: row[idx.Id], court: court, capacity: capacity, status: status };
    }
    return { ok: false, error: "unknown_reservation" };
  } finally {
    lock.releaseLock();
  }
}

function setBotSecret() {
  var properties = PropertiesService.getScriptProperties();
  if (properties.getProperty("BOT_SHARED_SECRET")) {
    Logger.log("already set");
    return;
  }
  var secret = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
  properties.setProperty("BOT_SHARED_SECRET", secret);
  Logger.log(secret);
}


/** -------- API impl (existing) -------- */
function isAllowlistedForAny_(ctx, items) {
  var uid = ctx && ctx.userId ? String(ctx.userId) : "";
  if (!uid) return false;

  var userGroup =
    ctx && ctx.user && ctx.user.Group
      ? String(ctx.user.Group).trim().toLowerCase()
      : "";

  return (items || []).some(function (it) {
    var allow = parseUserIdCsv_(it && it.VisibleToUserIds);
    if (allow.indexOf(uid) !== -1) return true;

    if (userGroup) {
      var groups = parseGroupCsv_(it && it.VisibleToGroups).map(function (g) {
        return String(g).trim().toLowerCase();
      });
      if (groups.indexOf(userGroup) !== -1) return true;
    }

    return false;
  });
}

function listReservations(ctx) {
  var userRole = String((ctx && ctx.role) || "guest").toLowerCase();

  var rs = sheetByName(RESERVATIONS_SHEET_NAME);
  var fs = sheetByName(FEES_SHEET_NAME);
  var rt = readTable_(rs);
  var ft = readTable_(fs);
  var rIdx = headerIndexMap_(rt.header);
  var fIdx = headerIndexMap_(ft.header);

  var hasVisibility = rIdx["Visibility"] !== undefined;
  var hasAllow = rIdx["VisibleToUserIds"] !== undefined;
  var hasGroupAllow = rIdx["VisibleToGroups"] !== undefined;

  var feesByRes = {};
  for (var j = 0; j < ft.rows.length; j++) {
    var rId = String(ft.rows[j][fIdx["ReservationId"]]);
    if (!feesByRes[rId]) feesByRes[rId] = [];
    feesByRes[rId].push({
      ReservationId: rId,
      FeeName: ft.rows[j][fIdx["FeeName"]],
      Amount: Number(ft.rows[j][fIdx["Amount"]]) || 0,
    });
  }

  var items = rt.rows.map(function (r) {
    var id = String(r[rIdx["Id"]]);
    var rawDate = r[rIdx["Date"]];
    var rawStart = r[rIdx["Start"]];
    var rawEnd = r[rIdx["End"]];
    var tz = Session.getScriptTimeZone();

    var dateStr =
      rawDate instanceof Date
        ? Utilities.formatDate(rawDate, tz, "yyyy-MM-dd")
        : rawDate;
    var startStr =
      rawStart instanceof Date
        ? Utilities.formatDate(rawStart, tz, "HH:mm")
        : rawStart;
    var endStr =
      rawEnd instanceof Date
        ? Utilities.formatDate(rawEnd, tz, "HH:mm")
        : rawEnd;

    return {
      Id: id,
      Date: dateStr,
      Start: startStr,
      End: endStr,
      Court: r[rIdx["Court"]],
      Capacity: Number(r[rIdx["Capacity"]]) || 0,
      BaseFee: Number(r[rIdx["BaseFee"]]) || 0,
      Status: String(r[rIdx["Status"]] || "reserved")
        .toLowerCase()
        .trim(),
      Visibility: hasVisibility
        ? normalizeVisibility_(r[rIdx["Visibility"]])
        : "member",
      VisibleToUserIds: hasAllow
        ? String(r[rIdx["VisibleToUserIds"]] || "").trim()
        : "",
      VisibleToGroups: hasGroupAllow
        ? String(r[rIdx["VisibleToGroups"]] || "").trim()
        : "",

      Fees: feesByRes[id] || [],
    };
  });

  // NEW: apply visibility filter
  items = items.filter(function (it) {
    return canSeeReservation_(ctx, it);
  });

  // Keep your current restriction: members/guests only see the next upcoming allowed event
  // BUT: if they are explicitly allowlisted on any event, allow full visibility of allowed items.
  var allowlisted = isAllowlistedForAny_(ctx, items);

  if ((userRole === "member" || userRole === "guest") && !allowlisted) {
    var now = new Date();
    items.sort(function (a, b) {
      return a.Date.localeCompare(b.Date) || a.Start.localeCompare(b.Start);
    });

    var nextEvent = items.find(function (item) {
      var eventStart = parseLocalDateTime_(item.Date, item.Start);

      return eventStart >= now;
    });

    items = nextEvent ? [nextEvent] : [];
  }

  return { ok: true, reservations: items };
}

function listAttendance_(e, ctx) {
  var resId =
    e && e.parameter && e.parameter.reservationId
      ? String(e.parameter.reservationId)
      : "";
  var month =
    e && e.parameter && e.parameter.month ? String(e.parameter.month) : "";

  var atSheet = sheetByName(ATTENDANCE_SHEET_NAME);
  var at = readTable_(atSheet);
  if (at.rows.length === 0) return { ok: true, attendees: [] };

  var idx = headerIndexMap_(at.header);
  var isAdmin = ctx && ctx.role === "admin";

  var resStatus = reservationStatusMap_();

  var hasUserIdCol = idx["UserId"] !== undefined;
  var currentUserId = ctx && ctx.userId ? String(ctx.userId) : "";

  var out = [];

  for (var i = 0; i < at.rows.length; i++) {
    var r = at.rows[i];
    var isCanceled = false;
    if (idx["ReservationId"] !== undefined) {
      var rid = String(r[idx["ReservationId"]] || "");
      isCanceled = rid && resStatus[rid] === "canceled";
    }

    // Filter: reservationId OR month OR all
    if (resId) {
      if (String(r[idx["ReservationId"]]) !== String(resId)) continue;
    } else if (month) {
      var d = r[idx["Date"]];
      var ds =
        d instanceof Date
          ? Utilities.formatDate(d, Session.getScriptTimeZone(), "yyyy-MM")
          : String(d).substring(0, 7);
      if (ds !== month) continue;
    }

    // Skip canceled rows (robust: handles 0, "0", false, "")
    if (idx["Present (1/0)"] !== undefined) {
      var presentRaw = r[idx["Present (1/0)"]];
      if (Number(presentRaw) === 0) continue;
    }

    var rowUserId = "";
    if (hasUserIdCol) rowUserId = String(r[idx["UserId"]] || "");

    var isSelf = rowUserId && currentUserId && rowUserId === currentUserId;

    var chargeVal = null;
    var paidVal = null;

    // Privacy: only admin or self sees Charge/PAID
    if (isAdmin || isSelf) {
      chargeVal =
        Number(
          r[
            idx["Charge (auto)"] !== undefined
              ? idx["Charge (auto)"]
              : idx["Charge"]
          ],
        ) || 0;

      // your sheet uses 1/0; keep same behavior
      paidVal = Number(r[idx["PAID"]]) || 0;

      // CANCELED = no charge, credit preserved
      if (isCanceled) {
        chargeVal = 0;
      }
    }

    out.push({
      Date: r[idx["Date"]],
      Hours: r[idx["Hours"]],
      Player: r[idx["Player Name"]],
      UserId: rowUserId || "", // ✅ add this
      Present: r[idx["Present (1/0)"]],
      Charge: chargeVal,
      PAID: paidVal,
      ReservationId: r[idx["ReservationId"]],
      _sheetRow: i + 2, // ✅ 1-based sheet row number
    });
  }

  return { ok: true, attendees: out };
}

// Credit accounting starts with attendance on December 1, 2026.
function creditRows_(userId) {
  var sh = sheetByName(ATTENDANCE_SHEET_NAME);
  var values = sh.getDataRange().getValues();
  var table = readTable_(sh);
  var idx = headerIndexMap_(table.header);
  var chargeCol = idx["Charge (auto)"] !== undefined ? idx["Charge (auto)"] : idx["Charge"];
  if ([idx["Date"], idx["UserId"], idx["Present (1/0)"], idx["PAID"], chargeCol].some(function (v) { return v === undefined; }))
    throw new Error("Attendance missing credit columns");
  var rows = [];
  values.slice(1).forEach(function (row, i) {
    if (!row.join("").trim()) return;
    var raw = row[idx["Date"]];
    var date = typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())
      ? new Date(Number(raw.slice(0, 4)), Number(raw.slice(5, 7)) - 1, Number(raw.slice(8, 10)))
      : parseSheetDate_(raw);
    if (!date || date < new Date(2026, 11, 1) || !userId ||
        String(row[idx["UserId"]]) !== String(userId) ||
        (Number(row[idx["Present (1/0)"]]) !== 1 &&
         !(idx["Status"] !== undefined && ["late", "released"].indexOf(String(row[idx["Status"]])) !== -1))) return;
    rows.push({ sheetRow: i + 2, date: date, paid: Number(row[idx["PAID"]]) || 0, charge: Number(row[chargeCol]) || 0 });
  });
  return { sheet: sh, paidCol: idx["PAID"] + 1, rows: rows };
}

function creditFor_(userId) {
  return round2_(creditRows_(userId).rows.reduce(function (total, row) {
    return total + Math.max(0, row.paid - row.charge);
  }, 0));
}

function applyCredits_(userId) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var data = creditRows_(userId);
    var rows = data.rows;
    var totalBefore = round2_(rows.reduce(function (sum, row) { return sum + row.paid; }, 0));
    var credits = rows.filter(function (row) { return row.paid > row.charge; });
    var open = rows.filter(function (row) { return row.paid < row.charge; })
      .sort(function (a, b) { return a.date - b.date || a.sheetRow - b.sheetRow; });
    var moved = 0;
    credits.forEach(function (credit) {
      open.forEach(function (target) {
        var amount = round2_(Math.min(credit.paid - credit.charge, target.charge - target.paid));
        if (amount <= 0) return;
        credit.paid = round2_(credit.paid - amount);
        target.paid = round2_(target.paid + amount);
        credit.changed = target.changed = true;
        moved = round2_(moved + amount);
      });
    });
    var totalAfter = round2_(rows.reduce(function (sum, row) { return sum + row.paid; }, 0));
    if (totalBefore !== totalAfter) throw new Error("Credit transfer changed PAID total");
    rows.forEach(function (row) {
      if (row.changed) data.sheet.getRange(row.sheetRow, data.paidCol).setValue(row.paid);
    });
    SpreadsheetApp.flush();
    return { moved: moved, credit: round2_(credits.reduce(function (sum, row) { return sum + Math.max(0, row.paid - row.charge); }, 0)) };
  } finally {
    lock.releaseLock();
  }
}

function applyCreditsSafely_(userId) {
  try { applyCredits_(userId); } catch (err) { console.error("Credit application failed: " + err); }
}

// Waitlist and late-cancel rules begin with December 2026 reservations.
function waitlistDate_(res) {
  if (!res || !res.Date) return "";
  if (typeof res.Date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(res.Date.trim())) return res.Date.trim();
  var d = parseSheetDate_(res.Date);
  return d ? Utilities.formatDate(d, "America/Los_Angeles", "yyyy-MM-dd") : "";
}

function attendanceStatus_(sh, table) {
  var idx = headerIndexMap_(table.header);
  if (idx.Status === undefined) {
    sh.getRange(1, table.header.length + 1).setValue("Status");
    table.header.push("Status");
    idx.Status = table.header.length - 1;
  }
  return idx;
}

// Called while the script lock is held. Return affected users for credit application after unlocking.
function releaseLate_(sh, table, idx, reservationId) {
  for (var i = 0; i < table.rows.length; i++) {
    var row = table.rows[i];
    if (String(row[idx.ReservationId]) !== String(reservationId) || row[idx.Status] !== "late") continue;
    var charge = idx["Charge (auto)"] !== undefined ? idx["Charge (auto)"] : idx.Charge;
    sh.getRange(i + 2, charge + 1).setValue(0);
    sh.getRange(i + 2, idx.Status + 1).setValue("released");
    row[charge] = 0; row[idx.Status] = "released";
    return idx.UserId === undefined ? "" : row[idx.UserId];
  }
  return "";
}

function promote_(reservationId, res, sh, table, idx) {
  var count = table.rows.filter(function (row) {
    return String(row[idx.ReservationId]) === String(reservationId) && Number(row[idx["Present (1/0)"]]) === 1;
  }).length;
  var capacity = Number(res.Capacity) || 0, affected = [];
  var rate = round2_((Number(res.BaseFee) || 0) + sum_((res.Fees || []).map(function (f) { return Number(f.Amount) || 0; })));
  for (var i = 0; capacity > 0 && count < capacity && i < table.rows.length; i++) {
    var row = table.rows[i];
    if (String(row[idx.ReservationId]) !== String(reservationId) || row[idx.Status] !== "waitlist") continue;
    var userId = idx.UserId === undefined ? "" : row[idx.UserId];
    var user = userId ? findUserById_(userId) : null;
    var kids = householdKids_(user);
    var charge = kids.indexOf(String(row[idx["Player Name"]] || "").trim().toLowerCase()) !== -1 ? Math.min(rate, 5) : rate;
    var chargeCol = idx["Charge (auto)"] !== undefined ? idx["Charge (auto)"] : idx.Charge;
    sh.getRange(i + 2, idx["Present (1/0)"] + 1).setValue(1);
    sh.getRange(i + 2, idx.Status + 1).setValue("");
    sh.getRange(i + 2, chargeCol + 1).setValue(charge);
    row[idx["Present (1/0)"]] = 1; row[idx.Status] = ""; row[chargeCol] = charge;
    affected.push(userId, releaseLate_(sh, table, idx, reservationId));
    count++;
  }
  return affected;
}

function signup_(payload, ctx) {
  if (!payload || !payload.reservationId)
    return { ok: false, error: "bad_request" };

  var res = findReservation_(payload.reservationId);
  if (!res) return { ok: false, error: "reservation_not_found" };

  // Serialize attendance reads and writes, including admin overrides.
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
  var sh = sheetByName(ATTENDANCE_SHEET_NAME);
  var attendees = readTable_(sh);
  var hasUserId = idxHasHeader_(attendees.header, "UserId");
  var enabled = waitlistDate_(res) >= "2026-12-01";
  var creditUsers = [];
  if (enabled) attendanceStatus_(sh, attendees);

  // ---- Determine players to add ----
  var players = [];

  if (ctx.role === "admin") {
    if (!payload.players || !payload.players.length)
      return { ok: false, error: "bad_request" };
    players = payload.players
      .map(function (p) {
        return String(p || "").trim();
      })
      .filter(Boolean);
    if (!players.length) return { ok: false, error: "bad_request" };
  } else {
    var myName = String((ctx.user && ctx.user.Name) || "").trim();
    if (!myName) return { ok: false, error: "missing_user_name" };

    var incoming =
      payload.players && payload.players.length
        ? payload.players.map(function (p) {
            return String(p || "").trim();
          })
        : [];

    if (!incoming.length) incoming = [myName];

    // Ensure user is included at least once
    var hasMe = incoming.some(function (p) {
      return p && p.toLowerCase() === myName.toLowerCase();
    });
    if (!hasMe) incoming.unshift(myName);

    // Replace blanks with myName
    players = incoming
      .map(function (p) {
        return p ? p : myName;
      })
      .filter(Boolean);
  }

  // Existing present players already occupy a spot and must not be added twice.
  var idx = headerIndexMap_(attendees.header);
  var presentNames = {};
  var presentCount = 0;
  attendees.rows.forEach(function (row) {
    if (String(row[idx["ReservationId"]]) !== String(res.Id) ||
        Number(row[idx["Present (1/0)"]]) !== 1) return;
    presentCount++;
    presentNames[String(row[idx["Player Name"]] || "").trim().toLowerCase()] = true;
  });
  players = players.filter(function (name) {
    var key = name.toLowerCase();
    if (presentNames[key]) return false;
    presentNames[key] = true;
    return true;
  });
  var capacity = Number(res.Capacity) || 0;
  var waitlisted = enabled && ctx.role !== "admin" && capacity > 0 && presentCount >= capacity;
  if (!waitlisted && ctx.role !== "admin" && capacity > 0 && presentCount + players.length > capacity) {
    return { ok: false, error: "full", spotsLeft: Math.max(0, capacity - presentCount) };
  }

  // ---- Per-person pricing ----
  var perPerson = Number(res.BaseFee) || 0;
  perPerson += sum_(
    (res.Fees || []).map(function (f) {
      return Number(f.Amount) || 0;
    }),
  );
  perPerson = round2_(perPerson);

  // Optional overrides:
  // - perPersonAmount is explicit per-person number
  // - totalAmount is treated as per-person for backward compatibility
  if (
    payload &&
    payload.perPersonAmount !== undefined &&
    payload.perPersonAmount !== null &&
    payload.perPersonAmount !== ""
  ) {
    perPerson = round2_(Number(payload.perPersonAmount) || perPerson);
  } else if (
    payload &&
    payload.totalAmount !== undefined &&
    payload.totalAmount !== null &&
    payload.totalAmount !== ""
  ) {
    perPerson = round2_(Number(payload.totalAmount) || perPerson);
  }

  // ---- Build rows (2D array) ----
  var householdKids = householdKids_(ctx.user);
  var rows = players.map(function (p) {
    var rowObj = {};
    attendees.header.forEach(function (h) {
      rowObj[h] = "";
    });

    rowObj["Date"] = res.Date;
    rowObj["Hours"] = DEFAULT_HOURS;
    rowObj["Player Name"] = p;
    rowObj["Present (1/0)"] = waitlisted ? 0 : 1;
    if (waitlisted) rowObj["Status"] = "waitlist";
    rowObj["Charge (auto)"] = householdKids.indexOf(p.trim().toLowerCase()) !== -1
      ? Math.min(perPerson, 5) : perPerson;
    if (waitlisted) rowObj["Charge (auto)"] = 0;
    rowObj["PAID"] = ctx.role === "admin" && payload.markPaid ? perPerson : 0;

    rowObj["ReservationId"] = res.Id;

    if (hasUserId) {
      if (ctx.role !== "admin") {
        rowObj["UserId"] = ctx.userId; // bind ALL rows to the submitter
      } else {
        var u = findUserByName_(p);
        rowObj["UserId"] = u && u.Active ? u.UserId : "";
      }
    }

    // Convert to row array in header order
    return attendees.header.map(function (h) {
      return rowObj[h];
    });
  });

  if (rows.length) {
    sh.getRange(
      sh.getLastRow() + 1,
      1,
      rows.length,
      attendees.header.length,
    ).setValues(rows);
  }

  if (enabled && !waitlisted) players.forEach(function () {
    creditUsers.push(releaseLate_(sh, attendees, idx, res.Id));
  });
  var result = waitlisted ? { ok: true, waitlisted: players.length } : {
    ok: true,
    perPerson: perPerson,
    count: players.length,
    totalDue: round2_(perPerson * players.length),
  };
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
  creditUsers.forEach(function (id) { if (id) applyCreditsSafely_(id); });
  applyCreditsSafely_(ctx.user && ctx.user.UserId);
  return result;
}

function unrsvp_(payload, ctx) {
  if (!payload.reservationId)
    return { ok: false, error: "missing_reservation_id" };

  var sheetRow = Number(payload.sheetRow || 0);
  if (!sheetRow || sheetRow < 2) return { ok: false, error: "bad_request" };

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var affected = [];
  try {
  var sh = sheetByName(ATTENDANCE_SHEET_NAME);
  var t = readTable_(sh);
  var idx = headerIndexMap_(t.header);

  if (idx["Present (1/0)"] === undefined)
    return { ok: false, error: "missing_present_column" };

  // Read the target row values from the sheet
  // sheetRow is 1-based; range row index in table rows[] is sheetRow - 2
  var tableRowIndex = sheetRow - 2;
  if (tableRowIndex < 0 || tableRowIndex >= t.rows.length)
    return { ok: false, error: "row_not_found" };

  var row = t.rows[tableRowIndex];

  // Optional safety: ensure reservation matches if provided
  if (payload.reservationId && idx["ReservationId"] !== undefined) {
    if (String(row[idx["ReservationId"]]) !== String(payload.reservationId)) {
      return { ok: false, error: "reservation_mismatch" };
    }
  }

  // Permission check: admin can cancel anyone; others only cancel their own rows (when UserId exists)
  var isAdmin = ctx && ctx.role === "admin";

  if (!isAdmin) {
    if (idx["UserId"] === undefined)
      return { ok: false, error: "missing_userid_column" };
    var rowUserId = String(row[idx["UserId"]] || "");
    if (!rowUserId || String(rowUserId) !== String(ctx.userId)) {
      return { ok: false, error: "forbidden" };
    }
  }

  var res = findReservation_(payload.reservationId);
  var date = waitlistDate_(res), enabled = date >= "2026-12-01";
  if (enabled) idx = attendanceStatus_(sh, t);
  var wasPresent = Number(row[idx["Present (1/0)"]]) === 1;
  var status = enabled ? String(row[idx.Status] || "") : "";
  if (enabled && status === "waitlist") {
    sh.getRange(sheetRow, idx.Status + 1).setValue("");
  } else if (enabled && wasPresent) {
    var start = res.Start instanceof Date ? Utilities.formatDate(res.Start, "America/Los_Angeles", "HH:mm") : String(res.Start || "").trim();
    var match = start.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
    if (match) {
      var hour = Number(match[1]);
      if (match[3]) hour = hour % 12 + (match[3].toUpperCase() === "PM" ? 12 : 0);
      var startAt = Utilities.parseDate(date + " " + ("0" + hour).slice(-2) + ":" + match[2], "America/Los_Angeles", "yyyy-MM-dd HH:mm");
      var remaining = startAt.getTime() - Date.now();
      if (remaining >= 0 && remaining <= 30 * 60 * 60 * 1000) {
        sh.getRange(sheetRow, idx.Status + 1).setValue("late");
        row[idx.Status] = "late";
      }
    }
  }
  sh.getRange(sheetRow, idx["Present (1/0)"] + 1).setValue(0);
  row[idx["Present (1/0)"]] = 0;
  if (enabled && wasPresent) affected = promote_(payload.reservationId, res, sh, t, idx);
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
  affected.forEach(function (id) { if (id) applyCreditsSafely_(id); });
  return { ok: true };
}

function markPaid_(payload) {
  var sh = sheetByName(ATTENDANCE_SHEET_NAME);
  var at = readTable_(sh);
  var idx = headerIndexMap_(at.header);

  if (idx["PAID"] === undefined)
    return { ok: false, error: "missing_paid_column" };

  var chargeCol =
    idx["Charge (auto)"] !== undefined ? idx["Charge (auto)"] : idx["Charge"];

  // ✅ Preferred: direct update by sheetRow (unambiguous)
  var sheetRow = Number(payload.sheetRow || 0);
  if (sheetRow && sheetRow >= 2) {
    var tableRowIndex = sheetRow - 2;
    if (tableRowIndex < 0 || tableRowIndex >= at.rows.length) {
      return { ok: false, error: "row_not_found" };
    }

    // Optional safety: ensure reservation matches
    if (payload.reservationId && idx["ReservationId"] !== undefined) {
      var row = at.rows[tableRowIndex];
      if (String(row[idx["ReservationId"]]) !== String(payload.reservationId)) {
        return { ok: false, error: "reservation_mismatch" };
      }
    }

    var charge =
      chargeCol !== undefined
        ? Number(at.rows[tableRowIndex][chargeCol]) || 0
        : 0;

    sh.getRange(sheetRow, idx["PAID"] + 1).setValue(payload.paid ? charge : 0);
    applyCreditsSafely_(at.rows[tableRowIndex][idx["UserId"]]);
    return { ok: true };
  }

  // 🔁 Backward-compatible fallback (ONLY if unambiguous)
  if (!payload.reservationId || !payload.player)
    return { ok: false, error: "bad_request" };

  var matches = [];
  for (var i = 0; i < at.rows.length; i++) {
    var r = at.rows[i];
    if (
      String(r[idx["ReservationId"]]) === String(payload.reservationId) &&
      String(r[idx["Player Name"]]).trim().toLowerCase() ===
        String(payload.player).trim().toLowerCase() &&
      (idx["Present (1/0)"] === undefined ||
        Number(r[idx["Present (1/0)"]]) !== 0)
    ) {
      matches.push(i);
    }
  }

  if (matches.length === 0) return { ok: false, error: "player_not_found" };
  if (matches.length > 1)
    return { ok: false, error: "ambiguous_match_use_sheetrow" };

  var rowIndex = matches[0];
  var charge =
    chargeCol !== undefined ? Number(at.rows[rowIndex][chargeCol]) || 0 : 0;

  sh.getRange(rowIndex + 2, idx["PAID"] + 1).setValue(
    payload.paid ? charge : 0,
  );
  applyCreditsSafely_(at.rows[rowIndex][idx["UserId"]]);
  return { ok: true };
}

/**
 * Upserts a reservation.
 * Recommends: "Status" column in "Reservations" sheet (Issue #31)
 */
function upsertReservation_(payload) {
  var sh = sheetByName(RESERVATIONS_SHEET_NAME);

  var status = String(payload.Status || "reserved")
    .toLowerCase()
    .trim();
  var visibility = normalizeVisibility_(payload.Visibility);

  var row = {
    Id: payload.Id || nextReservationId_(),
    Date: payload.Date,
    Start: payload.Start,
    End: payload.End,
    Court: payload.Court,
    Capacity: payload.Capacity,
    BaseFee: payload.BaseFee,
    Status: status,
    Visibility: visibility,
    VisibleToUserIds: String(payload.VisibleToUserIds || "").trim(),
    VisibleToGroups: String(payload.VisibleToGroups || "").trim(),
  };

  upsertRowById_(sh, "Id", row);
  return { ok: true, reservation: row };
}

function addFee_(payload) {
  var sh = sheetByName(FEES_SHEET_NAME);
  sh.appendRow([payload.ReservationId, payload.FeeName, payload.Amount]);
  return { ok: true };
}

function findReservation_(id) {
  var rs = readTable_(sheetByName(RESERVATIONS_SHEET_NAME));
  var idx = headerIndexMap_(rs.header);

  for (var i = 0; i < rs.rows.length; i++) {
    var r = rs.rows[i];
    if (String(r[idx["Id"]]) === String(id)) {
      return {
        Id: String(r[idx["Id"]]),
        Date: r[idx["Date"]],
        Start: r[idx["Start"]],
        End: r[idx["End"]],
        Court: r[idx["Court"]],
        Capacity: Number(r[idx["Capacity"]]) || 0,
        BaseFee: Number(r[idx["BaseFee"]]) || 0,
        Status: String(r[idx["Status"]] || "reserved")
          .toLowerCase()
          .trim(),
        Fees: listFeesFor_(String(r[idx["Id"]])),
      };
    }
  }
  return null;
}

function listFeesFor_(reservationId) {
  var fs = readTable_(sheetByName(FEES_SHEET_NAME));
  var idx = headerIndexMap_(fs.header);

  return fs.rows
    .filter(function (r) {
      return String(r[idx["ReservationId"]]) === reservationId;
    })
    .map(function (r) {
      return {
        ReservationId: reservationId,
        FeeName: r[idx["FeeName"]],
        Amount: Number(r[idx["Amount"]]) || 0,
      };
    });
}

/** -------- Auth: Users / Tokens / Sessions --------
Roles:
- admin
- member
- guest
*/

function auth_loginWithPin_(payload) {
  // DEBUG
  Logger.log("login payload: " + JSON.stringify(payload));

  var loginId = String(
    payload.loginId || // preferred (camelCase)
      payload.loginid || // in case client lowercases
      payload.login || // alias
      payload.phone ||
      payload.email ||
      "",
  ).trim();

  var pin = String(payload.pin || "").trim();

  if (!loginId || !pin) return { ok: false, error: "bad_request" };

  // Prefer hashed lookup
  var user = findUserByLoginIdentifier_(loginId);

  // Backward-compat: if LoginHash isn't populated yet, fallback to phone/email lookup
  if (!user) {
    var c = canonicalizeLogin_(loginId);
    if (c.ok && c.kind === "phone") user = findUserByPhone_(c.normalized);
    if (c.ok && c.kind === "email") user = findUserByEmail_(c.normalized);
  }

  if (!user || !user.Active) return { ok: false, error: "invalid_login" };

  var role = String(user.Role || "").toLowerCase();
  if (
    role !== "admin" &&
    role !== "memberplus" &&
    role !== "member" &&
    role !== "guest"
  )
    return { ok: false, error: "invalid_login" };

  if (!verifyPin_(pin, user.PinHash))
    return { ok: false, error: "invalid_login" };

  var session = createSession_(user.UserId, user.Role);
  return { ok: true, session: session };
}

function auth_requestMagicLink_(payload) {
  var email = normalizeEmail_(payload.email);
  if (!email)
    return {
      ok: true,
      message: "If approved, you will receive an email shortly.",
    };

  var user = findUserByLoginIdentifier_(email) || findUserByEmail_(email); // fallback during migration

  // 1. Approved Guest: Send a new fresh link
  if (
    user &&
    user.Active &&
    String(user.Role).toLowerCase().trim() === "guest"
  ) {
    var token = createAuthToken_(user.UserId, MAGIC_LINK_TTL_MIN);
    sendMagicLinkEmail_(email, token);
    return {
      ok: true,
      message:
        "Welcome back! You are already approved. A new magic link has been sent to your email.",
    };
  }

  // 2. Pending Request: Tell them it is in progress
  if (findPendingApprovalByEmail_(email)) {
    return {
      ok: true,
      message:
        "Your request is currently pending approval. We will email you once approved!",
    };
  }

  // 3. New Request: Submit for approval
  createApprovalRequest_(email, String(payload.name || "").trim());
  return {
    ok: true,
    message:
      "Your access request has been submitted! We will email you a magic link once approved.",
  };
}

function auth_consumeToken_(payload) {
  var token = String(payload.token || "").trim();
  if (!token) return { ok: false, error: "bad_request" };

  var tok = findAuthToken_(token);
  if (!tok) return { ok: false, error: "invalid_token" };
  if (tok.Used) return { ok: false, error: "token_used" };
  if (tok.ExpiresAtMs < Date.now())
    return { ok: false, error: "token_expired" };

  markAuthTokenUsed_(token);

  var user = findUserById_(tok.UserId);
  if (!user || !user.Active) return { ok: false, error: "invalid_user" };

  var session = createSession_(user.UserId, user.Role);
  return { ok: true, session: session };
}

function auth_whoami_(payload) {
  var sessionId = String(payload.sessionId || "").trim();
  if (!sessionId) return { ok: true, user: null };

  var sess = findSession_(sessionId);
  if (!sess) return { ok: true, user: null };
  if (sess.ExpiresAtMs < Date.now()) return { ok: true, user: null };

  var user = findUserById_(sess.UserId);
  if (!user || !user.Active) return { ok: true, user: null };

  // minimal user payload
  return {
    ok: true,
    user: {
      userId: user.UserId,
      role: String(user.Role || "guest")
        .toLowerCase()
        .trim(),
      name: user.Name,
      venmo: user.Venmo,
      hasKids: householdKids_(user).length > 0,
      credit: creditFor_(user.UserId),
      canSeeFinances: canSeeFinances_({ role: user.Role, userId: user.UserId }),
    },
  };
}

function auth_logout_(payload) {
  var sessionId = String(payload.sessionId || "").trim();
  if (!sessionId) return { ok: true };

  deleteSession_(sessionId);
  return { ok: true };
}

/** -------- Users helpers -------- */
function listUsers_(ctx) {
  var t = readTable_(sheetByName(USERS_SHEET_NAME));
  if (!t.header || t.header.length === 0) return { ok: true, users: [] };

  var idx = headerIndexMap_(t.header);

  var rows = t.rows
    .map(function (r) {
      var activeRaw = r[idx["Active"]];
      var active =
        String(activeRaw).trim() === "1" ||
        String(activeRaw).toLowerCase() === "true";

      var role = String(r[idx["Role"]] || "")
        .toLowerCase()
        .trim();
      var name = String(r[idx["Name"]] || "").trim();
      var userId = String(r[idx["UserId"]] || "").trim();

      return { active: active, role: role, name: name, userId: userId };
    })
    .filter(function (u) {
      if (!u.active) return false;
      if (!u.name || !u.userId) return false;
      var includeGuests =
        ctx && String(ctx.role || "").toLowerCase() === "admin";

      return (
        u.role === "admin" ||
        u.role === "memberplus" ||
        u.role === "member" ||
        (includeGuests && u.role === "guest")
      );
    })
    .map(function (u) {
      return { UserId: u.userId, Name: u.name };
    });

  // Optional: de-dupe by UserId (NOT by name)
  var seen = {};
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var id = String(rows[i].UserId);
    if (!seen[id]) {
      seen[id] = true;
      out.push(rows[i]);
    }
  }

  // Optional: sort by Name for UI dropdown friendliness (safe now because UserId stays attached)
  out.sort(function (a, b) {
    return String(a.Name).localeCompare(String(b.Name));
  });

  return { ok: true, users: out };
} /* listUsers_ */

function listGroups_() {
  var sh = sheetByName(USERS_SHEET_NAME);
  var t = readTable_(sh);
  if (!t.header || t.header.length === 0) return { ok: true, groups: [] };

  var idx = headerIndexMap_(t.header);
  if (idx["Group"] === undefined) return { ok: true, groups: [] };

  var set = {};
  for (var i = 0; i < t.rows.length; i++) {
    var g = String(t.rows[i][idx["Group"]] || "").trim();
    if (g) set[g] = true;
  }

  var groups = Object.keys(set).sort(function (a, b) {
    return a.toLowerCase().localeCompare(b.toLowerCase());
  });

  return { ok: true, groups: groups };
}


function reportSummary_(sessionUser, params) {
  params = params || {};

  var tz = Session.getScriptTimeZone();
  var today = new Date();

  // ---- Resolve target user (default: self) ----
  var selfUserId = String(
    sessionUser.UserId || sessionUser.userId || sessionUser.id || "",
  ).trim();

  var isAdmin =
    String(sessionUser.Role || sessionUser.role || "")
      .toLowerCase()
      .trim() === "admin";

  var targetUserId = selfUserId;

  // Admin can request a report for another user
  var forUserId =
    params.forUserId !== undefined && params.forUserId !== null
      ? String(params.forUserId).trim()
      : "";

  if (forUserId) {
    if (!isAdmin) throw new Error("forUserId is admin-only");
    targetUserId = forUserId;
  }

  if (!targetUserId) throw new Error("missing_user_id");

  // ---- Date range ----
  // Default range: last 30 days through today
  var fromStr = params.from || "";
  var toStr = params.to || "";

  var from = fromStr
    ? parseYmd_(fromStr)
    : new Date(today.getTime() - 30 * 86400000);
  var to = toStr ? parseYmd_(toStr) : today;

  // Normalize end-of-day inclusive
  to = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);

  // ---- Read Attendance ----
  var sh = getSheet_(ATTENDANCE_SHEET_NAME);
  var values = sh.getDataRange().getValues();

  // Helper: resolve name for UI label (best effort)
  var reportForName = null;
  if (isAdmin && targetUserId !== selfUserId) {
    var u = findUserById_(targetUserId);
    reportForName = u && u.Name ? String(u.Name).trim() : null;
  } else {
    reportForName = sessionUser.Name ? String(sessionUser.Name).trim() : null;
  }

  if (values.length < 2) {
    return {
      reportFor: { userId: targetUserId, name: reportForName },
      userId: targetUserId, // keep existing field for backward compat
      range: { from: formatYmd_(from, tz), to: formatYmd_(to, tz) },
      totals: { plays: 0, charges: 0, paid: 0, balance: 0 },
      byReservation: [],
    };
  }

  var headers = values[0];
  var idx = indexMap_(headers);
  var resStatus = reservationStatusById_();
  var reservationTimes = {};
  var resValues = getSheet_(RESERVATIONS_SHEET_NAME).getDataRange().getValues();
  if (resValues.length > 1) {
    var resIdx = indexMap_(resValues[0]);
    resValues.slice(1).forEach(function (row) {
      var id = String(row[resIdx["Id"]] || "").trim();
      function time(value) {
        return value instanceof Date ? Utilities.formatDate(value, tz, "HH:mm") : String(value || "");
      }
      if (id) reservationTimes[id] = { start: time(row[resIdx["Start"]]), end: time(row[resIdx["End"]]) };
    });
  }

  // Expected headers:
  // Date, Hours, Player Name, UserId, Present (1/0), Charge (auto), PAID, ReservationId
  var rows = values.slice(1);

  var totals = { plays: 0, charges: 0, paid: 0, balance: 0 };
  var byRes = {}; // key: ReservationId -> aggregate

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];

    var rUserId = String(r[idx["UserId"]] || "").trim();
    if (rUserId !== String(targetUserId)) continue;

    var present = Number(r[idx["Present (1/0)"]] || r[idx["Present"]] || 0);
    var attendanceStatus = String(r[idx["Status"]] || "").toLowerCase().trim();
    var lateCancel = present !== 1 && attendanceStatus === "late";
    if (attendanceStatus === "released" || attendanceStatus === "waitlist") continue;
    if (present !== 1 && !lateCancel) continue;

    var dt = parseSheetDate_(r[idx["Date"]]);
    if (!dt) continue;
    if (dt < from || dt > to) continue;

    var reservationId = String(r[idx["ReservationId"]] || "").trim();
    var status = String(resStatus[reservationId] || "reserved")
      .toLowerCase()
      .trim();

    // ✅ If proposed, do not show it at all (never happened)
    if (status === "proposed") continue;

    var rawCharge = num_(r[idx["Charge (auto)"]] || r[idx["Charge"]] || 0);
    var paid = num_(r[idx["PAID"]] || 0);

    // ✅ If canceled, payment is not required:
    //    - charge becomes 0
    //    - paid becomes credit (balance negative)
    var charge = status === "canceled" ? 0 : rawCharge;

    // Totals:
    // - plays: count only non-canceled actual plays (reserved)
    if (status !== "canceled" && !lateCancel) totals.plays += 1;

    totals.charges += charge;
    totals.paid += paid;

    var playerName = String(
      r[idx["Player Name"]] || r[idx["PlayerName"]] || "",
    ).trim();

    if (!byRes[reservationId]) {
      byRes[reservationId] = {
        reservationId: reservationId,
        date: formatYmd_(dt, tz),
        status: status,
        lateCancel: false,
        players: [],
        start: (reservationTimes[reservationId] || {}).start || "",
        end: (reservationTimes[reservationId] || {}).end || "",
        rows: [],
        charges: 0,
        paid: 0,
      };
    }

    if (lateCancel) byRes[reservationId].lateCancel = true;
    if (playerName) byRes[reservationId].players.push(playerName);
    if (targetUserId === selfUserId) {
      byRes[reservationId].rows.push({
        name: playerName,
        isSelf: playerName.toLowerCase() === String(reportForName || "").toLowerCase(),
        lateCancel: lateCancel,
        charge: charge,
        paid: paid,
      });
    }
    byRes[reservationId].charges += charge;
    byRes[reservationId].paid += paid;
  }

  totals.balance = round2_(totals.charges - totals.paid);

  // Build array sorted desc by date
  var byReservation = Object.keys(byRes)
    .map(function (k) {
      var it = byRes[k];
      // de-dupe player list while preserving order
      var seen = {};
      it.players = it.players.filter(function (n) {
        if (seen[n]) return false;
        seen[n] = true;
        return true;
      });
      it.balance = round2_(it.charges - it.paid);
      it.charges = round2_(it.charges);
      it.paid = round2_(it.paid);
      return it;
    })
    .sort(function (a, b) {
      return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    });

  return {
    reportFor: { userId: targetUserId, name: reportForName }, // ✅ NEW
    userId: targetUserId, // keep existing field
    range: { from: formatYmd_(from, tz), to: formatYmd_(to, tz) },
    totals: {
      plays: totals.plays,
      charges: round2_(totals.charges),
      paid: round2_(totals.paid),
      balance: totals.balance,
    },
    byReservation: byReservation,
  };

} /* reportSummary_ */


function adminReport_(ctx, params) {
  requireRole_(ctx, ["admin"]);

  var from = (params.from || "").trim(); // YYYY-MM-DD
  var to = (params.to || "").trim(); // YYYY-MM-DD
  var userId = (params.userId || "").trim();

  var preset = (params.preset || "month").trim();
  var now = new Date();
  var range = computeRange_(preset, from, to, now);

  // ---- Read Reservations as array rows ----
  var resSheet = getSheet_(RESERVATIONS_SHEET_NAME);
  var resT = readTable_(resSheet);
  var rIdx = headerIndexMap_(resT.header);

  var resById = {};
  for (var i = 0; i < resT.rows.length; i++) {
    var rr = resT.rows[i];
    var id =
      rIdx["Id"] !== undefined ? String(rr[rIdx["Id"]] || "").trim() : "";
    if (!id) continue;

    resById[id] = {
      Id: id,
      Date: formatYmdFromAny_(
        rIdx["Date"] !== undefined ? rr[rIdx["Date"]] : "",
      ),
      Start: rIdx["Start"] !== undefined ? rr[rIdx["Start"]] || "" : "",
      End: rIdx["End"] !== undefined ? rr[rIdx["End"]] || "" : "",
      Court: rIdx["Court"] !== undefined ? rr[rIdx["Court"]] || "" : "",
      Status:
        rIdx["Status"] !== undefined
          ? String(rr[rIdx["Status"]] || "reserved")
              .toLowerCase()
              .trim()
          : "reserved",
    };
  }

  // ---- Read Attendance as array rows ----
  var attSheet = getSheet_(ATTENDANCE_SHEET_NAME);
  var attT = readTable_(attSheet);
  var aIdx = headerIndexMap_(attT.header);

  var presentCol =
    aIdx["Present (1/0)"] !== undefined
      ? aIdx["Present (1/0)"]
      : aIdx["Present"];
  var playerCol =
    aIdx["Player Name"] !== undefined ? aIdx["Player Name"] : aIdx["Player"];
  var ridCol =
    aIdx["ReservationId"] !== undefined
      ? aIdx["ReservationId"]
      : aIdx["ReservationID"];
  var uidCol = aIdx["UserId"] !== undefined ? aIdx["UserId"] : aIdx["UserID"];
  var dateCol = aIdx["Date"];
  var paidCol = aIdx["PAID"];
  var chargeCol =
    aIdx["Charge (auto)"] !== undefined
      ? aIdx["Charge (auto)"]
      : aIdx["Charge"];

  var rows = [];
  for (var j = 0; j < attT.rows.length; j++) {
    var ar = attT.rows[j];

    var present = num_(presentCol !== undefined ? ar[presentCol] : 0);
    if (present !== 1) continue;

    var rid = String(ridCol !== undefined ? ar[ridCol] : "").trim();
    if (!rid) continue;

    var uid = String(uidCol !== undefined ? ar[uidCol] : "").trim();
    if (userId && uid !== userId) continue;

    var dt = formatYmdFromAny_(dateCol !== undefined ? ar[dateCol] : "");
    if (!dt) continue;
    if (dt < range.from || dt > range.to) continue;

    var player = String(playerCol !== undefined ? ar[playerCol] : "").trim();

    var charge = round2_(num_(chargeCol !== undefined ? ar[chargeCol] : 0));
    var paid = round2_(num_(paidCol !== undefined ? ar[paidCol] : 0));

    var resMeta = resById[rid] || {
      Id: rid,
      Date: dt,
      Status: "reserved",
      Start: "",
      End: "",
      Court: "",
    };

    var status = String(resMeta.Status || "reserved").toLowerCase();
    var isCanceled = status === "canceled";

    rows.push({
      date: dt,
      reservationId: rid,
      status: status,
      start: resMeta.Start || "",
      end: resMeta.End || "",
      court: resMeta.Court || "",
      player: player,
      userId: uid || "",
      charge: charge,
      paid: paid,
      isCanceled: isCanceled,
    });
  }

  // Totals with your canceled rules
  var totals = {
    uniquePlayers: 0,
    checkinsActive: 0,
    checkinsCanceled: 0,
    chargesActive: 0,
    paidActive: 0,
    outstandingActive: 0,
    paidCanceled: 0,
    creditCanceled: 0,
    netCollected: 0,
  };

  var uniq = {};
  for (var k = 0; k < rows.length; k++) {
    var x = rows[k];
    uniq[x.player] = true;

    if (x.isCanceled) {
      totals.checkinsCanceled += 1;
      // exclude canceled from charges, but if they paid, treat as credit bucket
      if (x.paid > 0) totals.paidCanceled += x.paid;
    } else {
      totals.checkinsActive += 1;
      totals.chargesActive += x.charge;
      totals.paidActive += x.paid;
    }
  }

  totals.uniquePlayers = Object.keys(uniq).length;
  totals.chargesActive = round2_(totals.chargesActive);
  totals.paidActive = round2_(totals.paidActive);
  totals.paidCanceled = round2_(totals.paidCanceled);
  totals.creditCanceled = totals.paidCanceled; // same value, different meaning
  totals.outstandingActive = round2_(totals.chargesActive - totals.paidActive);
  totals.netCollected = round2_(totals.paidActive + totals.paidCanceled);

  // Groupings: byUser and byReservation (both useful for admin)
  var byUser = {};
  var byReservation = {};

  // ✅ Seed "zero rows" for all active users so the UI can show users with no activity
  // If a specific userId filter is passed, only seed that one.
  var roster = listUsers_(ctx).users || [];
  for (var ru = 0; ru < roster.length; ru++) {
    var u = roster[ru];
    var uid = String(u.UserId || "").trim();
    if (!uid) continue;
    if (userId && uid !== userId) continue;

    if (!byUser[uid]) {
      byUser[uid] = {
        userId: uid,
        players: {},
        checkinsActive: 0,
        chargesActive: 0,
        paidActive: 0,
        outstandingActive: 0,
        paidCanceled: 0,
        creditCanceled: 0,
        netCollected: 0,
      };
    }
  }

  for (var m = 0; m < rows.length; m++) {
    var r0 = rows[m];

    // byUser
    var ukey = r0.userId || "(no user)";
    if (!byUser[ukey]) {
      byUser[ukey] = {
        userId: ukey,
        players: {},
        checkinsActive: 0,
        chargesActive: 0,
        paidActive: 0,
        outstandingActive: 0,
        paidCanceled: 0,
        creditCanceled: 0,
        netCollected: 0,
      };
    }
    var U = byUser[ukey];
    U.players[r0.player] = true;

    if (r0.isCanceled) {
      if (r0.paid > 0) U.paidCanceled += r0.paid;
    } else {
      U.checkinsActive += 1;
      U.chargesActive += r0.charge;
      U.paidActive += r0.paid;
    }

    // byReservation
    var rkey = r0.reservationId;
    if (!byReservation[rkey]) {
      byReservation[rkey] = {
        reservationId: rkey,
        date: r0.date,
        status: r0.status,
        start: r0.start,
        end: r0.end,
        court: r0.court,
        players: [],
        chargesActive: 0,
        paidActive: 0,
        outstandingActive: 0,
        paidCanceled: 0,
        creditCanceled: 0,
        netCollected: 0,
      };
    }
    var R = byReservation[rkey];
    R.players.push(r0.player);

    if (r0.isCanceled) {
      if (r0.paid > 0) R.paidCanceled += r0.paid;
    } else {
      R.chargesActive += r0.charge;
      R.paidActive += r0.paid;
    }
  }

  // finalize
  var byUserArr = [];
  Object.keys(byUser).forEach(function (key) {
    var U2 = byUser[key];
    U2.uniquePlayers = Object.keys(U2.players).length;
    delete U2.players;
    U2.chargesActive = round2_(U2.chargesActive);
    U2.paidActive = round2_(U2.paidActive);
    U2.paidCanceled = round2_(U2.paidCanceled);
    U2.creditCanceled = U2.paidCanceled;
    U2.outstandingActive = round2_(U2.chargesActive - U2.paidActive);
    U2.netCollected = round2_(U2.paidActive + U2.paidCanceled);
    byUserArr.push(U2);
  });

  var byResArr = [];
  Object.keys(byReservation).forEach(function (key) {
    var R2 = byReservation[key];
    R2.chargesActive = round2_(R2.chargesActive);
    R2.paidActive = round2_(R2.paidActive);
    R2.paidCanceled = round2_(R2.paidCanceled);
    R2.creditCanceled = R2.paidCanceled;
    R2.outstandingActive = round2_(R2.chargesActive - R2.paidActive);
    R2.netCollected = round2_(R2.paidActive + R2.paidCanceled);
    byResArr.push(R2);
  });

  // sort by date desc for tables
  byResArr.sort(function (a, b) {
    return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
  });

  return {
    ok: true,
    range: range,
    totals: totals,
    byUser: byUserArr,
    byReservation: byResArr,
    // optional: send raw rows if you want a ledger view later
    rows: rows,
  };
} /* adminReport_ */

/* ---------------- helpers (safe + small) ---------------- */

function computeRange_(preset, from, to, now) {
  function ymd_(d) {
    var pad = function (n) {
      return String(n).padStart(2, "0");
    };
    return (
      d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate())
    );
  }

  var end = new Date(now);
  var start = new Date(now);

  if (preset === "all") {
    return { from: "1900-01-01", to: ymd_(end) };
  }

  if (preset === "range") {
    return { from: from || ymd_(end), to: to || ymd_(end) };
  }

  if (preset === "week") {
    // Monday-start
    var day = end.getDay(); // 0 Sun
    var diff = day === 0 ? -6 : 1 - day;
    start.setDate(end.getDate() + diff);
    return { from: ymd_(start), to: ymd_(end) };
  }

  if (preset === "30d") {
    start.setDate(end.getDate() - 30);
    return { from: ymd_(start), to: ymd_(end) };
  }

  // default month
  start.setDate(1);
  return { from: ymd_(start), to: ymd_(end) };
}

function formatYmdFromAny_(v) {
  if (!v) return "";
  // already yyyy-mm-dd?
  var s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  var d = v instanceof Date ? v : new Date(v);
  if (isNaN(d.getTime())) return "";
  var pad = function (n) {
    return String(n).padStart(2, "0");
  };
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}

/*** helpers (add if you don't already have equivalents) ***/
function indexMap_(headers) {
  var m = {};
  for (var i = 0; i < headers.length; i++) m[String(headers[i]).trim()] = i;
  return m;
}

function getSheet_(name) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error("Missing sheet: " + name);
  return sh;
}

function num_(v) {
  var n = Number(v);
  return isFinite(n) ? n : 0;
}

function round2_(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// Accept Date objects, serials, or strings like "1/16/2026"
function parseSheetDate_(v) {
  if (!v && v !== 0) return null;

  // Already a Date
  if (v instanceof Date) {
    return new Date(v.getFullYear(), v.getMonth(), v.getDate());
  }

  // Sheets serial date
  if (typeof v === "number") {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  // MM/DD/YYYY or M/D/YYYY
  if (typeof v === "string") {
    const m = v.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) return null;

    const month = Number(m[1]) - 1;
    const day = Number(m[2]);
    const year = Number(m[3]);

    return new Date(year, month, day);
  }

  return null;
}

function parseYmd_(s) {
  // "YYYY-MM-DD"
  var parts = String(s).split("-");
  if (parts.length !== 3) return new Date(s);
  return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

function formatYmd_(d, tz) {
  return Utilities.formatDate(d, tz, "yyyy-MM-dd");
}

function idxHasHeader_(header, colName) {
  for (var i = 0; i < header.length; i++) {
    if (String(header[i]).trim() === colName) return true;
  }
  return false;
}

function findUserByName_(name) {
  var target = String(name || "")
    .trim()
    .toLowerCase();
  if (!target) return null;

  var t = readTable_(sheetByName(USERS_SHEET_NAME));
  var idx = headerIndexMap_(t.header);

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    var nm = String(r[idx["Name"]] || "")
      .trim()
      .toLowerCase();
    if (nm === target) return rowToUser_(t.header, r, idx);
  }
  return null;
}

function findUserByPhone_(phone) {
  var t = readTable_(sheetByName(USERS_SHEET_NAME));
  var idx = headerIndexMap_(t.header);

  if (idx["Phone"] === undefined) return null;

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    var p = normalizePhone_(r[idx["Phone"]]);
    if (p && p === phone) return rowToUser_(t.header, r, idx);
  }
  return null;
}

function findUserByEmail_(email) {
  var t = readTable_(sheetByName(USERS_SHEET_NAME));
  var idx = headerIndexMap_(t.header);

  if (idx["Email"] === undefined) return null;

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    var em = normalizeEmail_(r[idx["Email"]]);
    if (em && em === email) return rowToUser_(t.header, r, idx);
  }
  return null;
}

function findUserById_(userId) {
  var t = readTable_(sheetByName(USERS_SHEET_NAME));
  var idx = headerIndexMap_(t.header);

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    if (String(r[idx["UserId"]]) === String(userId))
      return rowToUser_(t.header, r, idx);
  }
  return null;
}

function findUserByLoginHash_(loginHash) {
  var t = readTable_(sheetByName(USERS_SHEET_NAME));
  var idx = headerIndexMap_(t.header);

  if (idx["LoginHash"] === undefined)
    throw new Error("Users sheet missing LoginHash column");

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    var h = String(r[idx["LoginHash"]] || "").trim();
    if (h && h === String(loginHash).trim())
      return rowToUser_(t.header, r, idx);
  }
  return null;
}

function findUserByLoginIdentifier_(loginInput) {
  var h = hashLoginId_(loginInput);
  if (!h) return null;
  return findUserByLoginHash_(h);
}

function isLoginHashTaken_(loginHash, exceptUserId) {
  var t = readTable_(sheetByName(USERS_SHEET_NAME));
  var idx = headerIndexMap_(t.header);
  if (idx["LoginHash"] === undefined)
    throw new Error("Users sheet missing LoginHash column");

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    var rowHash = String(r[idx["LoginHash"]] || "").trim();
    if (!rowHash) continue;
    if (rowHash === String(loginHash).trim()) {
      var uid = String(r[idx["UserId"]] || "").trim();
      if (!exceptUserId || uid !== String(exceptUserId).trim()) return true;
    }
  }
  return false;
}

function rowToUser_(header, row, idx) {
  var activeRaw = row[idx["Active"]];
  var active =
    String(activeRaw).trim() === "1" ||
    String(activeRaw).toLowerCase() === "true";

  return {
    UserId: String(row[idx["UserId"]] || "").trim(),
    Role: String(row[idx["Role"]] || "")
      .trim()
      .toLowerCase(),
    Name: String(row[idx["Name"]] || "").trim(),
    Phone: normalizePhone_(row[idx["Phone"]]),
    Email: normalizeEmail_(row[idx["Email"]]),
    LoginHash:
      idx["LoginHash"] !== undefined
        ? String(row[idx["LoginHash"]] || "").trim()
        : "",
    Venmo: String(row[idx["Venmo"]] || "").trim(),
    PinHash: String(row[idx["PinHash"]] || "").trim(),
    Active: active,
    Kids: idx["Kids"] === undefined ? [] : String(row[idx["Kids"]] || "").split(",").map(function (name) { return name.trim(); }).filter(Boolean),
    Household: idx["Household"] === undefined ? "" : String(row[idx["Household"]] || "").trim(),
    Group:
      idx["Group"] !== undefined ? String(row[idx["Group"]] || "").trim() : "",
  };
}

function householdKids_(user) {
  if (!user) return [];
  var names = {};
  function addKids(kids) {
    (kids || []).forEach(function (name) {
      var key = String(name || "").trim().toLowerCase();
      if (key) names[key] = true;
    });
  }
  addKids(user.Kids);
  var household = String(user.Household || "").trim();
  if (household) {
    var table = readTable_(sheetByName(USERS_SHEET_NAME));
    var idx = headerIndexMap_(table.header);
    table.rows.forEach(function (row) {
      var member = rowToUser_(table.header, row, idx);
      if (member.Active && member.Household === household) addKids(member.Kids);
    });
  }
  return Object.keys(names);
}

/** -------- Approval helpers -------- */
function listApprovals_() {
  var sh = sheetByName(APPROVALS_SHEET_NAME);
  var t = readTable_(sh);
  if (t.rows.length === 0) return { ok: true, requests: [] };
  var idx = headerIndexMap_(t.header);

  var pending = t.rows
    .filter(function (r) {
      return (
        String(r[idx["Status"]] || "")
          .trim()
          .toLowerCase() === "pending"
      );
    })
    .map(function (r) {
      return {
        RequestId: r[idx["RequestId"]],
        Email: r[idx["Email"]],
        Name: r[idx["Name"]],
        CreatedAt: r[idx["CreatedAt"]],
      };
    });

  return { ok: true, requests: pending };
}

function approveGuest_(payload) {
  var requestId = payload.requestId;
  if (!requestId) return { ok: false, error: "missing_request_id" };

  var ash = sheetByName(APPROVALS_SHEET_NAME);
  var at = readTable_(ash);
  var aidx = headerIndexMap_(at.header);

  var found = -1;
  var email = "";
  var name = "";

  for (var i = 0; i < at.rows.length; i++) {
    if (String(at.rows[i][aidx["RequestId"]]) === requestId) {
      found = i;
      email = at.rows[i][aidx["Email"]];
      name = at.rows[i][aidx["Name"]];
      break;
    }
  }

  if (found === -1) return { ok: false, error: "request_not_found" };

  // 1. Move to Users
  var ush = sheetByName(USERS_SHEET_NAME);
  var ut = readTable_(ush);
  var uidx = headerIndexMap_(ut.header);

  // find max userId
  var maxId = 0;
  for (var j = 0; j < ut.rows.length; j++) {
    var id = Number(ut.rows[j][uidx["UserId"]]) || 0;
    if (id > maxId) maxId = id;
  }

  var newUser = {};
  ut.header.forEach(function (h) {
    newUser[h] = "";
  });
  newUser["UserId"] = String(maxId + 1);
  newUser["Role"] = "guest";
  newUser["Name"] = name;
  newUser["Email"] = email;

  var h = hashLoginId_(email);
  if (!h) return { ok: false, error: "invalid_email" };
  newUser["LoginHash"] = h;

  newUser["Active"] = 1;

  ush.appendRow(
    ut.header.map(function (h) {
      return newUser[h];
    }),
  );

  // 2. Mark as approved
  var col = aidx["Status"] + 1;
  ash.getRange(found + 2, col).setValue("approved");

  // 3. Automatically send magic link email
  var token = createAuthToken_(newUser["UserId"], MAGIC_LINK_TTL_MIN);
  sendMagicLinkEmail_(email, token);

  return { ok: true };
}

/** -------- PIN hashing -------- */
function verifyPin_(pin, storedHash) {
  if (!storedHash) return false;
  var salt = getPinSalt_();
  var computed = sha256Hex_(salt + ":" + String(pin).trim());
  return computed === String(storedHash).trim();
}

function sha256Hex_(s) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    s,
    Utilities.Charset.UTF_8,
  );
  return bytes
    .map(function (b) {
      var v = b < 0 ? b + 256 : b;
      var h = v.toString(16);
      return h.length === 1 ? "0" + h : h;
    })
    .join("");
}

function getPinSalt_() {
  var props = PropertiesService.getScriptProperties();
  var salt = props.getProperty(PIN_SALT_PROPERTY_KEY);
  if (!salt)
    throw new Error(
      "PIN salt not set. Run setPinSalt_() once from the script editor.",
    );
  return salt;
}

// One-time helper: run manually in Apps Script editor to set a secret salt.
function setPinSalt_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(PIN_SALT_PROPERTY_KEY)) return "Already set";
  var salt = Utilities.getUuid() + Utilities.getUuid();
  props.setProperty(PIN_SALT_PROPERTY_KEY, salt);
  return "Set";
}

/** -------- AuthTokens helpers -------- */
function createAuthToken_(userId, ttlMin) {
  var token =
    Utilities.getUuid().replace(/-/g, "") +
    Utilities.getUuid().replace(/-/g, "");
  var now = Date.now();
  var expires = now + ttlMin * 60 * 1000;

  var sh = sheetByName(AUTHTOKENS_SHEET_NAME);
  var t = readTable_(sh);
  if (!t.header || t.header.length === 0)
    throw new Error("AuthTokens sheet missing header");

  var rowObj = {};
  t.header.forEach(function (h) {
    rowObj[h] = "";
  });

  rowObj["Token"] = token;
  rowObj["UserId"] = String(userId);
  rowObj["ExpiresAt"] = new Date(expires);
  rowObj["Used"] = 0;
  rowObj["CreatedAt"] = new Date(now);

  sh.appendRow(
    t.header.map(function (h) {
      return rowObj[h];
    }),
  );
  return token;
}

function findAuthToken_(token) {
  var sh = sheetByName(AUTHTOKENS_SHEET_NAME);
  var t = readTable_(sh);
  var idx = headerIndexMap_(t.header);

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    if (String(r[idx["Token"]]) === token) {
      var usedRaw = r[idx["Used"]];
      var used =
        String(usedRaw).trim() === "1" ||
        String(usedRaw).toLowerCase() === "true";

      var exp = r[idx["ExpiresAt"]];
      var expMs = exp instanceof Date ? exp.getTime() : new Date(exp).getTime();

      return {
        RowNum: i + 2,
        Token: token,
        UserId: String(r[idx["UserId"]]),
        ExpiresAtMs: expMs,
        Used: used,
      };
    }
  }
  return null;
}

function markAuthTokenUsed_(token) {
  var sh = sheetByName(AUTHTOKENS_SHEET_NAME);
  var t = readTable_(sh);
  var idx = headerIndexMap_(t.header);

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    if (String(r[idx["Token"]]) === token) {
      var rowNum = i + 2;
      var usedCol = idx["Used"] + 1;
      sh.getRange(rowNum, usedCol).setValue(1);
      return true;
    }
  }
  return false;
}

/** -------- Sessions helpers -------- */
function createSession_(userId, role) {
  var sessionId =
    Utilities.getUuid().replace(/-/g, "") +
    Utilities.getUuid().replace(/-/g, "");
  var now = Date.now();
  var expires = now + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

  var sh = sheetByName(SESSIONS_SHEET_NAME);
  var t = readTable_(sh);
  if (!t.header || t.header.length === 0)
    throw new Error("Sessions sheet missing header");

  var rowObj = {};
  t.header.forEach(function (h) {
    rowObj[h] = "";
  });

  rowObj["SessionId"] = sessionId;
  rowObj["UserId"] = String(userId);
  rowObj["Role"] = String(role).toLowerCase();
  rowObj["CreatedAt"] = new Date(now);
  rowObj["ExpiresAt"] = new Date(expires);
  rowObj["Revoked"] = 0;

  sh.appendRow(
    t.header.map(function (h) {
      return rowObj[h];
    }),
  );
  return { sessionId: sessionId, expiresAt: new Date(expires) };
}

function findSession_(sessionId) {
  var sh = sheetByName(SESSIONS_SHEET_NAME);
  var t = readTable_(sh);
  var idx = headerIndexMap_(t.header);

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    if (String(r[idx["SessionId"]]) === sessionId) {
      var revokedRaw = r[idx["Revoked"]];
      var revoked =
        String(revokedRaw).trim() === "1" ||
        String(revokedRaw).toLowerCase() === "true";

      if (revoked) return null;

      var exp = r[idx["ExpiresAt"]];
      var expMs = exp instanceof Date ? exp.getTime() : new Date(exp).getTime();

      return {
        RowNum: i + 2,
        SessionId: sessionId,
        UserId: String(r[idx["UserId"]]),
        Role: String(r[idx["Role"]]).toLowerCase(),
        ExpiresAtMs: expMs,
      };
    }
  }
  return null;
}

function deleteSession_(sessionId) {
  var sh = sheetByName(SESSIONS_SHEET_NAME);
  var t = readTable_(sh);
  var idx = headerIndexMap_(t.header);

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    if (String(r[idx["SessionId"]]) === sessionId) {
      var rowNum = i + 2;
      var col = idx["Revoked"] + 1;
      sh.getRange(rowNum, col).setValue(1);
      return true;
    }
  }
  return false;
}

function normalizeVisibility_(v) {
  v = String(v || "member")
    .toLowerCase()
    .trim();
  if (v === "admin" || v === "memberplus" || v === "member" || v === "guest")
    return v;
  return "member";
}

function reservationStatusById_() {
  var sh = getSheet_(RESERVATIONS_SHEET_NAME);
  var values = sh.getDataRange().getValues();
  if (values.length < 2) return {};

  var headers = values[0];
  var idx = indexMap_(headers);
  if (idx["Id"] == null) return {};

  var statusIdx = idx["Status"];
  var out = {};

  for (var r = 1; r < values.length; r++) {
    var id = String(values[r][idx["Id"]] || "").trim();
    if (!id) continue;

    var st =
      statusIdx != null
        ? String(values[r][statusIdx] || "")
            .toLowerCase()
            .trim()
        : "reserved";

    // normalize
    if (!st) st = "reserved";
    out[id] = st;
  }
  return out;
}

/** -------- Email sending -------- */
function sendMagicLinkEmail_(toEmail, token) {
  // Option A (recommended): link goes to your site and your frontend calls auth.consumeToken
  // Example: https://pickle.nadabarkada.com/#/login?token=...
  var link =
    APP_PUBLIC_BASE_URL.replace(/\/+$/, "") +
    "/?token=" +
    encodeURIComponent(token);

  // Option B: backend GET consumes token directly, then you’d need a redirect page; keeping it simple with Option A.
  // var link = ScriptApp.getService().getUrl() + '?action=auth.consumeToken&token=' + encodeURIComponent(token);

  var subject = "Pickle guest login link";
  var body =
    "Use this link to access the upcoming reservation and settle payment.\n\n" +
    link +
    "\n\n" +
    "This link expires in " +
    MAGIC_LINK_TTL_MIN +
    " minutes.";

  MailApp.sendEmail(toEmail, subject, body);
}

/** -------- Normalizers -------- */
function normalizeEmail_(s) {
  if (!s) return "";
  return String(s).trim().toLowerCase();
}

function normalizePhone_(s) {
  if (s === undefined || s === null || s === "") return "";
  // If it's a number (likely from Sheets), format it to avoid scientific notation (e.g., 6.26E+09)
  if (typeof s === "number") {
    s = s.toFixed(0);
  }
  var digits = String(s).replace(/[^\d]/g, "");
  // Allow US 10-digit, or 11-digit starting with 1
  if (digits.length === 11 && digits[0] === "1") digits = digits.substring(1);
  if (digits.length !== 10) return "";
  return digits;
}

/** -------- HASH -------- */
function generateMyHash() {
  const myPin = "1234"; // <-- Change this to the PIN you want!
  const salt =
    PropertiesService.getScriptProperties().getProperty("PIN_SALT_V1");
  const hash = sha256Hex_(salt + ":" + myPin);
  Logger.log("Your PIN Hash is: " + hash);
}

// --- Login canonicalization + deterministic hash (phone OR email) ---

function canonicalizeLogin_(raw) {
  raw = String(raw || "").trim();
  if (!raw) return { ok: false, error: "missing_login" };

  // Treat as email if it contains "@"
  if (raw.indexOf("@") >= 0) {
    var email = raw.toLowerCase().trim();
    // basic validation
    var re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!re.test(email)) return { ok: false, error: "invalid_email" };
    return { ok: true, kind: "email", normalized: email };
  }

  // Otherwise treat as phone
  var digits = raw.replace(/[^\d]/g, "");
  if (digits.length === 11 && digits[0] === "1") digits = digits.slice(1);
  if (digits.length !== 10) return { ok: false, error: "invalid_phone" };
  return { ok: true, kind: "phone", normalized: digits };
}

/**
 * Deterministic hash used for login lookup.
 * IMPORTANT: prefix kind to avoid phone/email collisions.
 * phone -> sha256("phone:8186539874")
 * email -> sha256("email:jay.torres@gmail.com")
 */
function hashLoginId_(input) {
  var c = canonicalizeLogin_(input);
  if (!c.ok) return "";
  return sha256Hex_(c.kind + ":" + c.normalized);
}

function migrateUsersToLoginHash() {
  var sh = sheetByName(USERS_SHEET_NAME);
  var t = readTable_(sh);
  var idx = headerIndexMap_(t.header);

  if (idx["LoginHash"] === undefined)
    throw new Error("Add LoginHash column first");

  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i];
    var existing = String(r[idx["LoginHash"]] || "").trim();
    if (existing) continue;

    var email =
      idx["Email"] !== undefined ? normalizeEmail_(r[idx["Email"]]) : "";
    var phone =
      idx["Phone"] !== undefined ? normalizePhone_(r[idx["Phone"]]) : "";

    var source = email || phone;
    if (!source) continue;

    var h = hashLoginId_(source);
    if (!h) {
      Logger.log("Row " + (i + 2) + " invalid login source: " + source);
      continue;
    }

    sh.getRange(i + 2, idx["LoginHash"] + 1).setValue(h);
  }

  Logger.log("Done migrating LoginHash.");
}

function migratePaidFlagToAmount_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(ATTENDANCE_SHEET_NAME);
  if (!sh) throw new Error("Missing sheet: " + ATTENDANCE_SHEET_NAME);

  var range = sh.getDataRange();
  var values = range.getValues();
  if (values.length < 2) return;

  var headers = values[0];
  var idx = indexMap_(headers);

  var paidCol = idx["PAID"];
  var chargeCol =
    idx["Charge (auto)"] !== undefined ? idx["Charge (auto)"] : idx["Charge"];

  if (paidCol == null || chargeCol == null)
    throw new Error("Missing PAID and/or Charge columns.");

  var changed = 0;

  for (var r = 1; r < values.length; r++) {
    var paid = values[r][paidCol];
    var charge = Number(values[r][chargeCol]) || 0;

    if (paid === "" || paid == null) {
      values[r][paidCol] = 0;
      changed++;
      continue;
    }

    var p = Number(paid);

    if (p === 1) {
      values[r][paidCol] = charge;
      changed++;
      continue;
    }
    if (p === 0) continue; // leave 0
    // p > 1 assume already dollars
  }

  range.setValues(values);
  Logger.log("migratePaidFlagToAmount_: updated rows: " + changed);
}

/** -------- Response helpers -------- */
function json_(obj, status) {
  // Apps Script ContentService cannot set HTTP status codes reliably.
  // We include status in the JSON for debugging.
  var out = obj || {};
  if (status) out.status = status;
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function sum_(arr) {
  return arr.reduce(function (a, b) {
    return a + (Number(b) || 0);
  }, 0);
}

/** ---- Setup note (one-time) ----
Create these headers exactly:

Reservations:  Id | Date | Start | End | Court | Capacity | BaseFee | Status | Visibility | VisibleToUserIds | VisibleToGroups
Users:         UserId | Role | Name | Phone | Email | LoginHash | Venmo | PinHash | Active | Group

Attendance: Date | Hours | Player Name | UserId | Present (1/0) | Charge (auto) | PAID | ReservationId
Fees:          ReservationId | FeeName | Amount

AuthTokens:    Token | UserId | ExpiresAt | Used | CreatedAt
Sessions:      SessionId | UserId | Role | CreatedAt | ExpiresAt | Revoked

Role values: admin | memberplus | member | guest
Active: 1 or 0

PIN hashing:
- Run setPinSalt_() once from the Apps Script editor to create a secret salt.
- For members/admins, set PinHash to sha256Hex_(salt + ":" + PIN).
  Easiest workflow: I can give you a tiny helper function to generate hashes for specific PINs if you want.
*/
