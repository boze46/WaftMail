import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "vite";
import { findChromium, findWebKit, launchChromium, launchWebKit } from "./engines.mjs";

const repo = process.env.WAFT_WORK_DIR;
const run = path.dirname(fileURLToPath(import.meta.url));
const result = await build({
  configFile: false,
  root: repo,
  logLevel: "warn",
  resolve: { alias: { "@": path.join(repo, "src") } },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  esbuild: { jsx: "automatic" },
  build: {
    write: false, minify: false, target: "es2022",
    lib: { entry: path.join(run, "reader-memory.tsx"), formats: ["iife"], name: "probe" },
  },
});
const output = (Array.isArray(result) ? result : [result]).flatMap((item) => item.output);
const code = output.find((item) => item.type === "chunk").code;
const webkit = process.argv.includes("--webkit");
const engine = await (webkit ? launchWebKit(findWebKit()) : launchChromium(findChromium()));
const report = { engine: engine.name };
try {
  const page = await engine.openPage();
  if (webkit) await page.raw("Heap.enable");
  const read = (expression) => page.evaluate(expression);
  const stats = () => read("probe.stats()");
  const call = (fn, ...args) => read("probe." + fn + "(" + args.map((arg) => JSON.stringify(arg)).join(",") + "); void 0");
  const until = async (fn, label) => {
    for (let tries = 0; tries < 150; tries++) {
      if (await fn()) return;
      await delay(10);
    }
    throw new Error("timed out waiting for " + label);
  };
  const memory = async (cards) => {
    await delay(450);
    const state = await stats();
    assert.equal(state.frames, 0);
    if (webkit) {
      await page.raw("Heap.gc");
      await delay(100);
      await page.raw("Heap.gc");
      const snap = JSON.parse((await page.raw("Heap.snapshot")).snapshotData);
      assert.equal(snap.version, 3);
      assert.equal(snap.nodes.length % 4, 0);
      let heapBytes = 0;
      let largeStringBytes = 0;
      let documents = 0;
      for (let pos = 0; pos < snap.nodes.length; pos += 4) {
        const size = snap.nodes[pos + 1];
        const cls = snap.nodeClassNames[snap.nodes[pos + 2]];
        heapBytes += size;
        if (cls === "string" && size >= 128 * 1024) largeStringBytes += size;
        if (cls === "Document" || cls === "HTMLDocument") documents += 1;
      }
      return { cards, heapBytes, largeStringBytes, documents, ...state };
    }
    await page.raw("HeapProfiler.collectGarbage");
    await delay(100);
    await page.raw("HeapProfiler.collectGarbage");
    const heap = await page.raw("Runtime.getHeapUsage");
    const dom = await page.raw("Memory.getDOMCounters");
    return { cards, ...heap, ...dom, ...state };
  };
  await read(code + "\n;void 0");
  const repetitions = process.argv.includes("--long") ? 192 : 48;
  await call("mount", "retention", repetitions + 1, false);
  const timings = [];
  const readAndClose = async (index) => {
    const start = performance.now();
    await call("select", index);
    await until(async () => (await stats()).ready, "image " + index);
    timings.push(performance.now() - start);
    await call("select", -1);
  };
  await readAndClose(0);
  report.retention = [await memory(1)];
  for (let i = 1; i <= repetitions; i++) {
    await readAndClose(i);
    if (i % (repetitions / 3) === 0) report.retention.push(await memory(i + 1));
  }
  await call("unmount");
  report.unmounted = await memory(0);
  report.previewMsP95 = timings.sort((a, b) => a - b)[Math.floor(timings.length * 0.95)];

  await call("mount", "burst", 48, true);
  for (let i = 0; i < 48; i++) {
    await call("select", i);
    await until(async () => (await stats()).frames === 1, "visible body " + i);
    await delay(16);
  }
  report.pendingBurst = await stats();
  for (let i = 0; i < 30; i++) {
    await call("settle");
    await delay(20);
    if ((await stats()).ready) break;
  }
  await until(async () => (await stats()).ready, "last preview");
  await call("select", -1);
  report.settledBurst = await memory(48);
  await call("unmount");
  report.declaredDarkMs = {};
  for (const entries of [250, 1000, 3000]) {
    const samples = [];
    for (let i = 0; i < 4; i++) samples.push(await read("probe.dark(" + entries + ")"));
    report.declaredDarkMs[entries * 3 + 1] = samples.slice(1).map((value) => +value.toFixed(1));
  }
  console.log(JSON.stringify(report, null, 2));
  if (!webkit && repetitions === 192) {
    const warmed = report.retention[1];
    const last = report.retention.at(-1);
    assert.equal(last.cards, 193);
    assert.equal(last.documents, warmed.documents, "Closing readers releases their documents");
    assert.equal(last.jsEventListeners, warmed.jsEventListeners, "Closing readers releases their listeners");
    assert.ok(last.backingStorageSize - warmed.backingStorageSize < 1024 * 1024, "Picture storage must stay bounded");
    assert.ok(last.usedSize - warmed.usedSize < 4 * 1024 * 1024, "The warmed JS heap must stay bounded");
    assert.ok(report.pendingBurst.peak <= 2, "At most two preview requests can be active");
    assert.ok(report.settledBurst.calls <= 3, "Leaving a message removes its queued preview");
  }
} finally {
  await engine.close();
}
