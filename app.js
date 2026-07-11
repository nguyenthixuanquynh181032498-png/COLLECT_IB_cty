const urlParams = new URLSearchParams(window.location.search);
const APP_TOKEN = urlParams.get("token") || localStorage.getItem("muasamcong_app_token") || "";
if (APP_TOKEN) localStorage.setItem("muasamcong_app_token", APP_TOKEN);

const state = {
  notices: [],
  details: [],
  noticeTable: null,
  detailTable: null,
};

const NOTICE_COLUMNS = [
  "search_day", "notify_no_stand", "status_text", "bid_name", "investor_name",
  "public_date", "invest_field_text", "province", "bid_close_time", "bid_close_date",
  "bid_submission_method", "bid_price", "has_lots", "is_multi_lot", "lot_count_detected",
  "lot_count_source", "detail_cache"
];

const DETAIL_COLUMNS = [
  "search_day", "notify_no_stand", "status_text", "bid_name", "investor_name",
  "bid_price", "has_lots", "lot_count_detected", "lot_index", "lot_no", "lot_name",
  "lot_price", "lot_estimate_price", "lot_price_ceiling", "lot_revenue_requirement",
  "lot_contract_size_min", "lot_execution_time", "goods_name", "goods_uom", "goods_qty",
  "goods_description", "row_type", "parse_status", "parse_note", "lot_source", "goods_source"
];

function $(id) { return document.getElementById(id); }

function setStatus(text, isError = false) {
  const el = $("status");
  el.textContent = text;
  el.style.background = isError ? "#7f1d1d" : "#162033";
}

function setProgress(text, done = 0, total = 1, detail = "") {
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 0;
  $("progressText").textContent = text;
  $("progressBar").value = pct;
  $("progressDetail").textContent = detail || `${done}/${total} (${pct}%)`;
}

function setBusy(isBusy) {
  ["btnScrape", "btnDetail", "btnPreload", "btnClearCache", "btnDownloadNotice", "btnDownloadDetail"].forEach((id) => {
    const el = $(id);
    if (el) el.disabled = isBusy;
  });
}

function todayISO() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

function multiKeywordFilter(headerValue, rowValue, rowData, filterParams) {
  if (!headerValue) return true;
  const keywords = headerValue
    .split(/[,;]+/)
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
  if (!keywords.length) return true;

  const value = String(rowValue ?? "").toLowerCase();
  return keywords.some((k) => value.includes(k)); // match bất kỳ từ nào (OR)
}

// function columnsFrom(keys) {
//   return keys.map((key) => ({
//     title: key,
//     field: key,
//     headerFilter: "input",
//     headerFilterPlaceholder: "lọc...",
//     width: key.includes("name") || key.includes("bid_name") || key.includes("description") || key.includes("note") ? 260 : 150,
//     hozAlign: typeof key === "number" ? "right" : "left",
//   }));
// }

function columnsFrom(keys) {
  return keys.map((key) => {
    const base = {
      title: key,
      field: key,
      width: key.includes("name") || key.includes("bid_name") || key.includes("description") || key.includes("note") ? 260 : 150,
      hozAlign: typeof key === "number" ? "right" : "left",
    };

    if (key === "bid_name") {
      return {
        ...base,
        headerFilter: "input",
        headerFilterPlaceholder: "vd: cầu, đường, thủy lợi",
        headerFilterFunc: multiKeywordFilter,
      };
    }

    return {
      ...base,
      headerFilter: "input",
      headerFilterPlaceholder: "lọc...",
    };
  });
}

function normalizeRows(rows, preferredColumns) {
  return rows.map((row, idx) => {
    const out = { _row_id: idx + 1 };
    for (const key of preferredColumns) out[key] = row[key] ?? "";
    for (const [key, value] of Object.entries(row)) {
      if (!(key in out) && key !== "raw") out[key] = value ?? "";
    }
    return out;
  });
}

function initTables() {
  state.noticeTable = new Tabulator("#noticeTable", {
    data: [],
    layout: "fitDataStretch",
    height: 460,
    selectableRows: true,
    pagination: true,
    paginationSize: 50,
    paginationSizeSelector: [25, 50, 100, 200, true],
    movableColumns: true,
    columns: [
      { formatter: "rowSelection", titleFormatter: "rowSelection", hozAlign: "center", headerSort: false, width: 48 },
      ...columnsFrom(NOTICE_COLUMNS),
    ],
  });

  state.detailTable = new Tabulator("#detailTable", {
    data: [],
    layout: "fitDataStretch",
    height: 520,
    pagination: true,
    paginationSize: 100,
    paginationSizeSelector: [50, 100, 200, true],
    movableColumns: true,
    columns: columnsFrom(DETAIL_COLUMNS),
  });
}

async function apiJson(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-App-Token": APP_TOKEN },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { detail: text }; }
  if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
  return data;
}

async function apiGet(url) {
  const res = await fetch(url, { headers: { "X-App-Token": APP_TOKEN } });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { detail: text }; }
  if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
  return data;
}

async function startJob(url, payload, label) {
  setBusy(true);
  setStatus(label);
  setProgress(label, 0, 1, "Dang gui yeu cau len server...");
  let started;
  try {
    started = await apiJson(url, payload);
  } catch (err) {
    setBusy(false);
    throw err;
  }
  const jobId = started.job_id;
  if (!jobId) throw new Error("Server khong tra ve job_id.");
  const startedAt = Date.now();
  while (true) {
    const job = await apiGet(`/api/jobs/${jobId}`);
    const elapsed = Math.round((Date.now() - startedAt) / 1000);
    const done = Number(job.done || 0);
    const total = Number(job.total || 1);
    const msg = job.message || label;
    setProgress(msg, done, total, `Trang thai: ${job.state} | ${msg} | ${done}/${total} | ${elapsed}s`);
    setStatus(msg, job.state === "error");
    if (job.state === "done") {
      setBusy(false);
      setProgress(job.message || "Hoan tat", 1, 1, `Hoan tat sau ${elapsed}s`);
      return job.result || {};
    }
    if (job.state === "error") {
      setBusy(false);
      throw new Error(job.error || job.message || "Job loi");
    }
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
}

async function scrape() {
  const payload = {
    start_day: $("startDay").value,
    end_day: $("endDay").value,
    workers: Number($("workers").value || 4),
  };
  const data = await startJob("/api/scrape-job", payload, "Đang lấy dữ liệu TBMT...");
  state.notices = data.rows || [];
  state.details = [];
  state.noticeTable.setData(normalizeRows(state.notices, NOTICE_COLUMNS));
  state.detailTable.setData([]);
  $("noticeCount").textContent = `${state.notices.length} dòng`;
  $("detailCount").textContent = "0 dòng";
  setStatus(`Đã lấy ${state.notices.length} TBMT`);
}

function selectedNoticeSourceRows() {
  const selected = state.noticeTable.getSelectedData();
  return selected.map((row) => state.notices[(row._row_id || 1) - 1]).filter(Boolean);
}

async function getDetail() {
  const rows = selectedNoticeSourceRows();
  if (!rows.length) throw new Error("Chưa chọn TBMT nào.");
  const data = await startJob("/api/detail-job", {
    rows,
    workers: Number($("detailWorkers").value || 4),
    preload: true,
  }, `Đang lấy detail cho ${rows.length} TBMT...`);
  state.details = data.rows || [];
  state.detailTable.setData(normalizeRows(state.details, DETAIL_COLUMNS));
  $("detailCount").textContent = `${state.details.length} dòng`;
  setStatus(`Đã có ${state.details.length} dòng data cuối`);
}

async function preloadSelected() {
  const rows = selectedNoticeSourceRows();
  if (!rows.length) throw new Error("Chưa chọn TBMT nào.");
  const data = await startJob("/api/preload-job", { rows, workers: Number($("detailWorkers").value || 4) }, `Đang preload detail cho ${rows.length} TBMT...`);
  setStatus(`Preload xong: ${JSON.stringify(data.summary)}`);
}

async function clearCache() {
  await apiJson("/api/cache/clear", {});
  setStatus("Đã xóa cache");
}

async function uploadFile(file) {
  if (!file) return;
  setStatus("Đang upload file...");
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/upload", { method: "POST", headers: { "X-App-Token": APP_TOKEN }, body: form });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
  state.notices = data.rows || [];
  state.noticeTable.setData(normalizeRows(state.notices, NOTICE_COLUMNS));
  $("noticeCount").textContent = `${state.notices.length} dòng`;
  setStatus(`Đã nạp ${state.notices.length} dòng từ file`);
}

function rowsForExport(table) {
  // Export exactly what the user is looking at after filters/search, not only the current page.
  return table.getData("active").map((row) => {
    const clean = { ...row };
    delete clean._row_id;
    return clean;
  });
}

async function downloadTable(table, prefix) {
  const rows = rowsForExport(table);
  if (!rows.length) throw new Error("Không có dòng nào để xuất CSV.");
  setStatus(`Đang lưu CSV ${prefix}...`);
  const result = await apiJson("/api/csv-file", { rows, prefix });
  setStatus(`Đã lưu ${result.count} dòng: ${result.path}`);
  setProgress("Đã lưu CSV", 1, 1, result.path || result.filename || "Hoàn tất");
  try {
    await apiJson("/api/open-output", { folder: result.folder });
  } catch (err) {
    // Saving succeeded; opening the folder is only a convenience.
    console.warn("Cannot open output folder", err);
  }
}

function bindEvents() {
  $("btnScrape").addEventListener("click", () => scrape().catch((e) => setStatus(e.message, true)));
  $("btnDetail").addEventListener("click", () => getDetail().catch((e) => setStatus(e.message, true)));
  $("btnPreload").addEventListener("click", () => preloadSelected().catch((e) => setStatus(e.message, true)));
  $("btnClearCache").addEventListener("click", () => clearCache().catch((e) => setStatus(e.message, true)));
  $("uploadFile").addEventListener("change", (ev) => uploadFile(ev.target.files[0]).catch((e) => setStatus(e.message, true)));
  $("btnDownloadNotice").addEventListener("click", () => downloadTable(state.noticeTable, "tbmt_gon").catch((e) => setStatus(e.message, true)));
  $("btnDownloadDetail").addEventListener("click", () => downloadTable(state.detailTable, "tbmt_data_cuoi").catch((e) => setStatus(e.message, true)));

  $("noticeSearch").addEventListener("input", (ev) => {
    const q = ev.target.value.toLowerCase();
    state.noticeTable.clearFilter(true);
    if (q) state.noticeTable.addFilter((data) => Object.values(data).some((v) => String(v).toLowerCase().includes(q)));
  });
  $("detailSearch").addEventListener("input", (ev) => {
    const q = ev.target.value.toLowerCase();
    state.detailTable.clearFilter(true);
    if (q) state.detailTable.addFilter((data) => Object.values(data).some((v) => String(v).toLowerCase().includes(q)));
  });
}

window.addEventListener("DOMContentLoaded", () => {
  $("startDay").value = todayISO();
  $("endDay").value = todayISO();
  initTables();
  bindEvents();
});

