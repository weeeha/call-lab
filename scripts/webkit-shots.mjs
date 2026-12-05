// Usage: PLAYWRIGHT_CORE=<path to playwright-core/index.mjs> node scripts/webkit-shots.mjs docs/screenshots
const { webkit } = await import(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const out = process.argv[2];
const b = await webkit.launch();
const errors = [];
for (const [name, url, w] of [
  ["calls", "http://localhost:5287/#/calls", 1440],
  ["call", "http://localhost:5287/#/calls/call-20261204-001547-9cc8", 1440],
  ["evals", "http://localhost:5287/#/evals", 1440],
  ["call-375", "http://localhost:5287/#/calls/call-20261204-001547-9cc8", 375],
]) {
  const p = await b.newPage({ viewport: { width: w, height: 900 } });
  p.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  p.on("console", (m) => m.type() === "error" && errors.push(`${name} console: ${m.text()}`));
  await p.goto(url); await p.waitForSelector("h1", { timeout: 15000 });
  const m = await p.evaluate(() => ({ h1: document.querySelector("h1")?.textContent, overflowX: document.documentElement.scrollWidth > innerWidth,
    bars: document.querySelectorAll("[data-seg], [style*='left:']").length, ua: navigator.userAgent.match(/Version\/[\d.]+.*Safari/)?.[0] }));
  console.log(name, JSON.stringify(m));
  await p.screenshot({ path: `${out}/safari-${name}.png` });
}
console.log("errors:", errors.length ? errors : "none");
await b.close();
