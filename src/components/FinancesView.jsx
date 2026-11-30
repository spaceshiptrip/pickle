import React, { useEffect, useState } from "react";
import { apiGet } from "../api";

const headings = new Set(["Summary", "What it costs", "Month by month", "What changes in December", "Monthly report from December"]);
const columns = ["Month", "Price per game", "Court rentals", "Membership dues", "Costs (courts + dues)", "Collected (Venmo)", "Over / short", "Notes"];
const money = (value) => typeof value === "number" ? value.toLocaleString("en-US", { style: "currency", currency: "USD" }) : value;

const summaryText = (value) => String(value ?? "").replace("The table and charts are on the 'Dec 2025 - Nov 2026' tab.", "The table and chart are below.");

function Summary({ rows }) {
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
    } else if (i === 0) {
      blocks.push(<p key={i} className="text-lg font-semibold">{a}</p>);
    } else if (/^\s*As of\b/i.test(a)) {
      blocks.push(<p key={i} className="text-sm text-slate-600 dark:text-slate-300">{a}</p>);
    } else {
      blocks.push(...row.filter((cell) => cell !== "").map((cell, j) => headings.has(cell.trim()) ? <h2 key={`${i}-${j}`} className="font-bold text-lg pt-2">{cell}</h2> : <p key={`${i}-${j}`} className="whitespace-pre-wrap text-sm">{cell}</p>));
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
  const months = (data?.months || []).filter((row) => row[0]);
  const max = Math.max(1, ...months.flatMap((row) => [Number(row[4]) || 0, Number(row[5]) || 0]));
  return <main className="min-h-screen bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 p-4">
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex items-center justify-between gap-4"><h1 className="text-2xl font-black text-blue-900 dark:text-blue-200">Finances</h1><button onClick={onDone} className="rounded-xl px-3 py-2 text-sm font-bold bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600">Back</button></div>
      {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
      {!data && !error && <p>Loading finances…</p>}
      {data && <>
        <section className="rounded-xl bg-white dark:bg-slate-800 shadow p-4 space-y-2">
          <Summary rows={data.summary} />
        </section>
        <section className="rounded-xl bg-white dark:bg-slate-800 shadow p-4">
          <h2 className="font-bold text-lg mb-2">Costs and collections</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 mb-4">Grey: costs · Blue: collected</p>
          <div className="space-y-4">{months.map((row, i) => {
            const costs = Math.max(0, Number(row[4]) || 0), collected = Math.max(0, Number(row[5]) || 0), difference = Number(row[6]);
            return <div key={i}><div className="font-semibold text-sm">{row[0]}</div><svg className="w-full h-10" viewBox="0 0 300 40" preserveAspectRatio="none" role="img" aria-label={`${row[0]}: costs ${money(row[4])}, collected ${money(row[5])}`}><rect x="0" y="2" width={costs / max * 300} height="15" fill="#94a3b8"/><rect x="0" y="22" width={collected / max * 300} height="15" fill="#3b82f6"/></svg><p className={`text-sm ${difference < 0 ? "text-red-700 dark:text-red-400" : difference > 0 ? "text-green-700 dark:text-green-400" : ""}`}>Over / short: {money(row[6])}</p></div>;
          })}</div>
        </section>
        <section className="rounded-xl bg-white dark:bg-slate-800 shadow p-4"><h2 className="font-bold text-lg mb-3">Month by month</h2><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr>{columns.map((column) => <th key={column} className="p-2 whitespace-nowrap border-b border-slate-200 dark:border-slate-700">{column}</th>)}</tr></thead><tbody>{months.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j} className="p-2 border-b border-slate-100 dark:border-slate-700">{j > 0 && j < 7 ? money(cell) : cell}</td>)}</tr>)}</tbody></table></div></section>
      </>}
    </div>
  </main>;
}
