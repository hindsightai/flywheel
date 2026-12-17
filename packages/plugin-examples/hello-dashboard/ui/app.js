// The bridge: same-origin fetches to the host, which asks the worker. The page is told which company and
// which plugin it is for through the query string the host builds the URL with.
const params = new URLSearchParams(location.search);
const companyId = params.get("companyId");
const pluginKey = params.get("plugin");
const base = `/api/v1/companies/${companyId}/plugins/${pluginKey}`;

async function load() {
  const res = await fetch(`${base}/bridge/data`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "summary", params: {} }) });
  const { result } = await res.json();
  document.getElementById("greeting").textContent = result.greeting;
  document.getElementById("ticks").textContent = String(result.ticks);
}
document.getElementById("reset").addEventListener("click", async () => {
  await fetch(`${base}/bridge/action`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "reset", params: {} }) });
  await load();
});
load();
