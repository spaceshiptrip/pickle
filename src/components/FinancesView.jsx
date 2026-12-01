import React, { useEffect, useState } from "react";
import { apiGet } from "../api";

const normalizeHeading = (value) => String(value ?? "").trim().toLowerCase();
const OPEN_SECTIONS = new Set(["summary", "what it costs", "what changes in december"]);
const headings = new Set(["Summary", "What it costs", "Month by month", "What changes in December", "Monthly report from December"]);
const columns = ["Month", "Price per game", "Court rentals", "Membership dues", "Costs (courts + dues)", "Collected (Venmo)", "Over / short", "Notes"];
const money = (value) => typeof value === "number"
  ? `${value < 0 ? "-" : ""}$${Math.round(Math.abs(value)).toLocaleString("en-US")}`
  : value;
const roundTextMoney = (value) => String(value ?? "").replace(/(-?)\$([\d,]+(?:\.\d+)?)/g, (_, sign, amount) => money(Number(`${sign}${amount.replace(/,/g, "")}`)));
const differenceText = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && value !== "" ? `${number < 0 ? "Short" : number > 0 ? "Ahead" : "Even"} ${money(Math.abs(number))}` : value;
};
const differenceClass = (value) => Number(value) < 0 ? "text-red-700 dark:text-red-400" : Number(value) > 0 ? "text-green-700 dark:text-green-400" : "";

const summaryText = (value) => roundTextMoney(value).replace("The table and charts are on the 'Dec 2025 - Nov 2026' tab.", "The table and chart are below.");

function Summary({ rows, intro = false }) {
  const blocks = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i].map(summaryText);
    const [a = "", b = ""] = row;
    if (a.trim() === "Item" || a.trim() === "Situation") {
      const tableRows = [];
      while (i + 1 < rows.length && summaryText(rows[i + 1][1]).trim()) {
        tableRows.push(rows[++i].map(summaryText));
      }
      blocks.push(<div key={i} className="rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-200 dark:divide-slate-700">{tableRows.map(([label, value, note], j) => <div key={j} className="p-3 text-sm"><div className={value.length > 14 ? "space-y-1" : "flex items-start justify-between gap-3"}><span className="font-medium min-w-0">{label}</span><span className={value.length > 14 ? "block font-semibold break-words" : "font-semibold whitespace-nowrap"}>{value}</span></div>{note && <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{note}</p>}</div>)}</div>);
    } else if (/^\s*(?:•|[1-9]\.)/.test(a)) {
      const ordered = /^\s*[1-9]\./.test(a);
      const pattern = ordered ? /^\s*[1-9]\.\s*/ : /^\s*•\s*/;
      const items = [a.replace(pattern, "")];
      while (i + 1 < rows.length && pattern.test(summaryText(rows[i + 1][0]))) items.push(summaryText(rows[++i][0]).replace(pattern, ""));
      const List = ordered ? "ol" : "ul";
      blocks.push(<List key={i} className={`${ordered ? "list-decimal" : "list-disc"} pl-5 text-sm space-y-1`}>{items.map((item, j) => <li key={j} className="whitespace-pre-wrap">{item}</li>)}</List>);
    } else if (intro && i === 0) {
      blocks.push(<p key={i} className="text-lg font-semibold">{a}</p>);
    } else if (/^\s*As of\b/i.test(a)) {
      blocks.push(<p key={i} className="text-sm text-slate-600 dark:text-slate-300">{a}</p>);
    } else {
      blocks.push(...row.filter((cell) => cell !== "").map((cell, j) => {
        const fresh = cell.match(/^(\s*Starting fresh:)([\s\S]*)$/i);
        return fresh ? <p key={`${i}-${j}`} className="whitespace-pre-wrap text-sm rounded-xl bg-blue-50 dark:bg-blue-900/20 p-3"><strong>{fresh[1]}</strong>{fresh[2]}</p> : <p key={`${i}-${j}`} className="whitespace-pre-wrap text-sm">{cell}</p>;
      }));
    }
  }
  return blocks;
}

export default function FinancesView({ onDone }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    apiGet({ action: "finances" }).then((result) => {
      if (!active) return;
      if (result.ok) setData(result);
      else setError(result.error || "Unable to load finances.");
    }).catch(() => { if (active) setError("Unable to load finances."); });
    return () => { active = false; };
  }, []);
  const sections = [];
  const intro = [];
  for (const row of data?.summary || []) {
    const headingIndex = row.findIndex((cell) => Array.from(headings).some((heading) => normalizeHeading(heading) === normalizeHeading(cell)));
    if (headingIndex !== -1) {
      const title = String(row[headingIndex]).trim();
      const section = { title, rows: [] };
      sections.push(section);
      const remaining = row.map((cell, i) => i === headingIndex ? "" : cell);
      if (remaining.some((cell) => String(cell ?? "").trim())) section.rows.push(remaining);
    } else {
      (sections.length ? sections[sections.length - 1].rows : intro).push(row);
    }
  }
  if (data && !sections.some((section) => normalizeHeading(section.title) === "month by month")) {
    sections.push({ title: "Month by month", rows: [] });
  }
  let totalIndex = 0;
  const months = (data?.months || []).filter((row) => row[0]).map((row) => {
    if (!String(row[0]).startsWith("Total")) return row;
    const label = /jun|\$10/i.test(String(row[0])) || totalIndex > 0
      ? "Total Jun - Oct 2026 ($10 games)" : "Total Dec 2025 - Oct 2026";
    totalIndex++;
    return [label, ...row.slice(1)];
  });
  const monthRows = months.filter((row) => !String(row[0]).startsWith("Total"));
  const totalRows = months.filter((row) => String(row[0]).startsWith("Total"));
  const hasNumbers = (row) => row.slice(1, 7).some((value) => value !== "" && value != null && Number.isFinite(Number(value)));
  const max = Math.max(1, ...monthRows.flatMap((row) => [Number(row[4]) || 0, Number(row[5]) || 0]));
  return <main className="min-h-screen bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 p-4">
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex items-center justify-between gap-4"><h1 className="text-2xl font-black text-blue-900 dark:text-blue-200">Finances</h1><button onClick={onDone} className="rounded-xl px-3 py-2 text-sm font-bold bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600">Back</button></div>
      {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
      {!data && !error && <p>Loading finances…</p>}
      {data && <>
        {intro.length > 0 && <section className="rounded-xl bg-white dark:bg-slate-800 shadow p-4 space-y-2"><Summary rows={intro} intro /></section>}
        {sections.map(({ title, rows }, index) => <details key={`${title}-${index}`} defaultOpen={OPEN_SECTIONS.has(normalizeHeading(title))} className="group rounded-xl bg-white dark:bg-slate-800 shadow">
          <summary className="flex min-h-[44px] w-full cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-bold text-lg [&::-webkit-details-marker]:hidden">
            <span>{title}</span><svg className="h-5 w-5 shrink-0 transition-transform group-open:rotate-180" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m5 7.5 5 5 5-5" /></svg>
          </summary>
          <div className="px-4 pb-4 space-y-4">
            {normalizeHeading(title) === "summary" && <div className="space-y-3">{totalRows.map((row, i) => <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-sm"><h4 className="font-bold">{row[0]}</h4><p>Courts + dues {money(row[4])} · Paid {money(row[5])}</p><p className={differenceClass(row[6])}>{differenceText(row[6])}</p></div>)}</div>}
            {rows.length > 0 && <div className="space-y-2"><Summary rows={rows} /></div>}
            {normalizeHeading(title) === "month by month" && <>
              <div>
                <h3 className="font-bold text-lg mb-2">Each month</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 mb-4"><span aria-hidden="true" className="inline-block w-3 h-3 mr-1 bg-slate-400" />Grey bar = court rentals + dues. <span aria-hidden="true" className="inline-block w-3 h-3 mr-1 bg-blue-500" />Blue bar = what players paid.</p>
                <div className="space-y-4">{monthRows.map((row, i) => {
                  if (!hasNumbers(row)) return <p key={i} className="text-sm italic text-slate-500 dark:text-slate-400">{row[0]} - waiting for the club statement</p>;
                  const costs = Math.max(0, Number(row[4]) || 0), collected = Math.max(0, Number(row[5]) || 0);
                  return <div key={i}><div className="font-semibold text-sm">{row[0]}</div><svg className="w-full h-10" viewBox="0 0 300 40" preserveAspectRatio="none" role="img" aria-label={`${row[0]}: costs ${money(row[4])}, collected ${money(row[5])}`}><rect x="0" y="2" width={costs / max * 300} height="15" fill="#94a3b8"/><rect x="0" y="22" width={collected / max * 300} height="15" fill="#3b82f6"/></svg><p className={`text-sm ${differenceClass(row[6])}`}>{differenceText(row[6])}</p></div>;
                })}</div>
              </div>
              <hr className="my-4 border-slate-200 dark:border-slate-700" />
              <div><h3 className="font-bold text-lg">The numbers</h3><p className="text-sm text-slate-600 dark:text-slate-300">Same figures as a table.</p></div>
              <div className="space-y-3 sm:hidden">{months.map((row, i) => <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3"><h3 className="font-bold">{row[0]}</h3>{!hasNumbers(row) ? <p className="mt-2 text-sm italic text-slate-500 dark:text-slate-400">waiting for statement</p> : <dl className="mt-2 space-y-1 text-sm">{columns.slice(1).map((column, j) => <div key={column} className="flex justify-between gap-3"><dt>{column}</dt><dd className={`text-right break-words min-w-0 ${j === 5 ? differenceClass(row[6]) : ""}`}>{j === 5 ? differenceText(row[6]) : j < 6 ? money(row[j + 1]) : row[j + 1]}</dd></div>)}</dl>}</div>)}</div>
              <div className="hidden sm:block overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr>{columns.map((column) => <th key={column} className="p-2 whitespace-nowrap border-b border-slate-200 dark:border-slate-700">{column}</th>)}</tr></thead><tbody>{months.map((row, i) => !hasNumbers(row) ? <tr key={i}><td className="p-2 border-b border-slate-100 dark:border-slate-700">{row[0]}</td><td colSpan={columns.length - 1} className="p-2 italic text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-700">waiting for statement</td></tr> : <tr key={i}>{row.map((cell, j) => <td key={j} className={`p-2 border-b border-slate-100 dark:border-slate-700 ${j === 6 ? differenceClass(cell) : ""}`}>{j === 6 ? differenceText(cell) : j > 0 && j < 7 ? money(cell) : cell}</td>)}</tr>)}</tbody></table></div>
            </>}
          </div>
        </details>)}
      </>}
    </div>
  </main>;
}
