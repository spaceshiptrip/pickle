// Configuration for the check-in app.
// TODO: Update these values for your deployment.

// Google Apps Script "web app" URL that writes to your Google Sheet.
export const APP_SCRIPT_URL =
    'https://script.google.com/macros/s/AKfycby89fHlt9v45mVqYrC1Lw2cOAGlcfBnAhU0aKv1ckIlQi4_YBpRPC8pQOwp2Tzwbi0D/exec';
export const PRICE_PER_PLAYER = 10;

// Venmo handle (e.g., '@John-Doe').
export const VENMO_HANDLE = '@Jay-Torres-367';

// Venmo link (e.g., 'https://venmo.com/John-Doe').
export const VENMO_URL = `https://venmo.com/${VENMO_HANDLE.replace('@', '')}`;

export function venmoPayUrl(amount, note) {
    return `${VENMO_URL}?${new URLSearchParams({ txn: 'pay', amount, note })}`;
}

// Admin contact (E.164 format)
export const JAY_PHONE_E164 = '+18186539874';

// src/config.js

export const COURT_LAT = 34.1478;
export const COURT_LON = -118.1445;

// optional: for clarity / future
export const COURT_CITY = 'Pasadena, CA';
export const COURT_TIMEZONE = 'America/Los_Angeles';
