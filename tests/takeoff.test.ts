// npx tsx --test tests/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRows, columnKey, evaluate, parseFormula, tryParse, unitsPerPoint } from "../src/viewer/model/takeoff";
import { calibrationFromRatio } from "../src/viewer/model/measure";
import { toCsv } from "../src/shell/markups/csv";
import type { CustomColumn, Markup } from "../src/viewer/model/types";

const style = { stroke: "#000", fill: null, width: 1, opacity: 1 };
const base = { page: 0, author: "Anna", createdAt: 0, style };
// 1:100 metric sheet → 1 pt = 0.35278 mm × 100 = 35.278 mm = 0.035278 m
const cal = calibrationFromRatio(100, "mm");
const k = 25.4 / 72 / 10; // m per pt at 1:100

test("units per point from a 1:100 calibration", () => {
  assert.ok(Math.abs(unitsPerPoint(cal, "metric")! - k) < 1e-12);
  assert.ok(Math.abs(unitsPerPoint(cal, "imperial")! - k / 0.3048) < 1e-12);
  assert.equal(unitsPerPoint(undefined, "metric"), null);
});

test("rect area/perimeter, closed polyline area, open polyline length", () => {
  const ms: Markup[] = [
    { ...base, id: "r", type: "rect", x: 0, y: 0, w: 100, h: 50, subject: "Hotel Zone" },
    { ...base, id: "p", type: "polyline", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], closed: true },
    { ...base, id: "o", type: "polyline", points: [{ x: 0, y: 0 }, { x: 30, y: 40 }, { x: 30, y: 140 }], closed: false },
  ];
  const rows = buildRows({ markups: ms, calibration: () => cal, columns: [], comments: new Map(), units: "metric" });
  assert.ok(Math.abs(rows[0]!.area! - 5000 * k * k) < 1e-9);
  assert.ok(Math.abs(rows[0]!.length! - 300 * k) < 1e-9);
  assert.equal(rows[0]!.subject, "Hotel Zone");
  assert.ok(Math.abs(rows[1]!.area! - 5000 * k * k) < 1e-9);
  assert.equal(rows[2]!.area, null);
  assert.ok(Math.abs(rows[2]!.length! - 150 * k) < 1e-9, "open path length = 50 + 100 pt");
});

test("uncalibrated page → null quantities", () => {
  const rows = buildRows({
    markups: [{ ...base, id: "r", type: "rect", x: 0, y: 0, w: 10, h: 10 }],
    calibration: () => undefined, columns: [], comments: new Map(), units: "metric",
  });
  assert.equal(rows[0]!.area, null);
  assert.equal(rows[0]!.length, null);
});

test("custom columns: number + formula referencing it + formula chaining", () => {
  const cols: CustomColumn[] = [
    { id: "c1", name: "Rate", key: "rate", type: "number", createdAt: 0 },
    { id: "c2", name: "Cost", key: "cost", type: "formula", formula: "area * rate", createdAt: 0 },
    { id: "c3", name: "Cost + 10%", key: "cost_10", type: "formula", formula: "round(cost * 1.1, 2)", createdAt: 0 },
    { id: "c4", name: "Bad", key: "bad", type: "formula", formula: "area * nope", createdAt: 0 },
  ];
  const m: Markup = { ...base, id: "r", type: "rect", x: 0, y: 0, w: 1000, h: 1000, fields: { c1: 4500 } };
  const [row] = buildRows({ markups: [m], calibration: () => cal, columns: cols, comments: new Map(), units: "metric" });
  const area = 1e6 * k * k;
  assert.ok(Math.abs((row!.custom.c2 as number) - area * 4500) < 1e-6);
  assert.equal(row!.custom.c3, Math.round(area * 4500 * 1.1 * 100) / 100);
  assert.equal(row!.custom.c4, null);
  assert.match(row!.errors!.c4!, /Unknown name "nope"/);
});

test("row cache: unchanged markups keep row identity", () => {
  const a: Markup = { ...base, id: "a", type: "rect", x: 0, y: 0, w: 1, h: 1 };
  const b: Markup = { ...base, id: "b", type: "rect", x: 5, y: 0, w: 1, h: 1 };
  const cache = new WeakMap();
  const inp = { calibration: () => cal, columns: [], comments: new Map(), units: "metric" as const };
  const r1 = buildRows({ ...inp, markups: [a, b] }, cache);
  const b2 = { ...b, x: 9 }; // "dragged"
  const r2 = buildRows({ ...inp, markups: [a, b2] }, cache);
  assert.equal(r1[0], r2[0], "untouched row is the same object");
  assert.notEqual(r1[1], r2[1]);
});

test("formula parser: precedence, unary minus, functions, errors", () => {
  assert.equal(evaluate(parseFormula("2 + 3 * 4"), {}), 14);
  assert.equal(evaluate(parseFormula("(2 + 3) * 4"), {}), 20);
  assert.equal(evaluate(parseFormula("-area + max(1, 7, 3)"), { area: 2 }), 5);
  assert.equal(evaluate(parseFormula("1.5e2 / 3"), {}), 50);
  for (const bad of ["", "2 +", "area)", "alert(1)", "constructor.constructor", "a[0]"]) assert.ok(tryParse(bad).error, bad);
});

test("column keys are unique identifiers", () => {
  assert.equal(columnKey("Cost per m²", []), "cost_per_m2");
  assert.equal(columnKey("Cost per m²", ["cost_per_m2"]), "cost_per_m2_2");
  assert.equal(columnKey("Area", []), "area_2");
  assert.equal(columnKey("1st fix", []), "c_1st_fix");
});

test("CSV: quoting, numbers, BOM, formula-injection guard", () => {
  const csv = toCsv(["Subject", "Area (m²)", "Note"], [["Hotel, L3", 12.3456789, 'He said "hi"'], ["=HYPERLINK(1)", null, "-x"]]);
  assert.ok(csv.startsWith("﻿"));
  const lines = csv.slice(1).trim().split("\r\n");
  assert.equal(lines[1], '"Hotel, L3",12.345679,"He said ""hi"""');
  assert.equal(lines[2], "'=HYPERLINK(1),,'-x");
});
