const errorMessage = document.querySelector("#error-message");
const loadingMessage = document.querySelector("#loading-message");
const filesBody = document.querySelector("#files-body");
const invoiceListBody = document.querySelector("#invoice-list-body");
const resultSection = document.querySelector("#result-section");
const invoiceContent = document.querySelector("#invoice-content");
const batchNotice = document.querySelector("#batch-notice");
const authSection = document.querySelector("#auth-section");
const authHeading = document.querySelector("#auth-heading");
const loginForm = document.querySelector("#login-form");
const registerForm = document.querySelector("#register-form");
const authToggle = document.querySelector("#auth-toggle");
const mainApp = document.querySelector("#main-app");
const filesPage = document.querySelector("#files-page");
const invoicesPage = document.querySelector("#invoices-page");
const filesTab = document.querySelector("#files-tab");
const invoicesTab = document.querySelector("#invoices-tab");
const parseAllButton = document.querySelector("#parse-all");

let pollInterval;
let filesById = new Map();

async function api(path, options = {}) {
  const { responseType, ...requestOptions } = options;
  const headers = new Headers(requestOptions.headers || {});
  const token = localStorage.getItem("token");
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  requestOptions.headers = headers;

  let response;
  try {
    response = await fetch(path, requestOptions);
  } catch (error) {
    throw new Error(`Network error (no HTTP status): ${error.message}`);
  }

  if (response.status === 401) {
    localStorage.removeItem("token");
    window.location.reload();
    throw new Error("Your session has expired. Please log in again.");
  }

  if (responseType === "blob" && response.ok) {
    return response.blob();
  }

  const responseText = await response.text();
  let data = null;
  if (responseText) {
    try {
      data = JSON.parse(responseText);
    } catch {
      data = responseText;
    }
  }

  if (!response.ok || (data && typeof data === "object" && data.error)) {
    const detail = data && typeof data === "object"
      ? data.detail || data.error || JSON.stringify(data)
      : data;
    throw new Error(`HTTP ${response.status}: ${detail || response.statusText}`);
  }
  return data;
}

async function handleLogin(event) {
  event.preventDefault();
  const credentials = new URLSearchParams(new FormData(loginForm));
  const result = await api("/login", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: credentials.toString(),
  });
  if (!result || !result.access_token) {
    throw new Error("The login response did not include an access token.");
  }

  localStorage.setItem("token", result.access_token);
  authSection.classList.add("hidden");
  mainApp.classList.remove("hidden");
  startPolling();
  await loadFiles();
}

async function handleRegister(event) {
  event.preventDefault();
  const formData = new FormData(registerForm);
  await api("/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: formData.get("username"),
      password: formData.get("password"),
    }),
  });
  window.alert("Registration successful. Please log in.");
  registerForm.reset();
  showLoginForm();
}

function handleLogout() {
  stopPolling();
  localStorage.removeItem("token");
  window.location.reload();
}

function showLoginForm() {
  loginForm.classList.remove("hidden");
  registerForm.classList.add("hidden");
  authHeading.textContent = "Log in";
  authToggle.textContent = "Need an account? Register";
}

// FIX: Only disable the specific button that was clicked, not the whole page.
async function runRequest(operation, triggerButton = null) {
  const originalButtonText = triggerButton?.textContent;
  if (triggerButton) {
    triggerButton.disabled = true;
    triggerButton.setAttribute("aria-busy", "true");
    const spinner = document.createElement("span");
    spinner.className = "spinner button-spinner";
    spinner.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = originalButtonText;
    triggerButton.replaceChildren(spinner, label);
  }
  errorMessage.hidden = true;

  // Only show the global loading bar for forms (login/upload), not row actions
  const isGlobalAction = !triggerButton;
  if (isGlobalAction) loadingMessage.hidden = false;

  try {
    await operation();
  } catch (error) {
    errorMessage.textContent = error.message;
    errorMessage.hidden = false;
  } finally {
    if (triggerButton) {
      triggerButton.disabled = false;
      triggerButton.removeAttribute("aria-busy");
      triggerButton.textContent = originalButtonText;
    }
    if (isGlobalAction) loadingMessage.hidden = true;
  }
}

function setBatchNotice(message, loading = false) {
  batchNotice.replaceChildren();
  if (loading) {
    const spinner = document.createElement("span");
    spinner.className = "spinner";
    spinner.setAttribute("aria-hidden", "true");
    batchNotice.append(spinner);
  }
  const text = document.createElement("span");
  text.textContent = message;
  batchNotice.append(text);
  batchNotice.classList.toggle("is-loading", loading);
}

function addCell(row, value, className = "") {
  const cell = document.createElement("td");
  cell.textContent = value ?? "—";
  if (className) cell.className = className;
  row.append(cell);
  return cell;
}

function actionButton(label, className, handler) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  if (className) button.className = className;
  // Pass the button itself to runRequest
  button.addEventListener("click", () => runRequest(handler, button));
  return button;
}

async function loadFiles() {
  const files = await api("/get_upload_data");
  renderFiles(files);
}

function renderFiles(files) {
  if (!Array.isArray(files)) {
    throw new Error("The file-list response was not an array.");
  }

  files.sort((left, right) => Number(left.id) - Number(right.id));
  filesById = new Map(files.map((file) => [String(file.id), file]));
  updateOverview(files);
  renderInvoices(files);
  filesBody.replaceChildren();

  if (files.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.className = "empty-state";
    cell.colSpan = 4;
    cell.textContent = "No files uploaded yet.";
    row.append(cell);
    filesBody.append(row);
    return;
  }

  files.forEach((file) => {
    const row = document.createElement("tr");
    const hasInvoice = file.invoice !== null && typeof file.invoice === "object";
    const status = hasInvoice ? file.invoice.status : file.status;

    addCell(row, file.id);
    addCell(row, file.filename);

    const statusClasses = {
      completed: "status-green",
      verified: "status-green",
      pending: "status-yellow",
      processing: "status-yellow",
      needs_review: "status-yellow",
      review: "status-yellow",
      failed: "status-red",
    };
    const statusCell = addCell(row, "");
    const statusBadge = document.createElement("span");
    statusBadge.className = `status-badge ${statusClasses[status] || "status-yellow"}`;
    statusBadge.textContent = statusLabel(status);
    statusCell.append(statusBadge);

    const actions = addCell(row, "", "actions");
    const group = document.createElement("div");
    group.className = "action-group";
    group.append(actionButton("Extract", "", () => extractFile(file.id)));

    if (!hasInvoice && status !== "processing") {
      group.append(actionButton("Parse", "", () => parseFile(file.id)));
    }

    if (hasInvoice) {
      group.append(actionButton("View", "", () => viewFile(file.id)));
      group.append(actionButton("Deep Parse (LLM)", "secondary-button", () => deepParseFile(file.id)));
      group.append(actionButton("Re-parse", "secondary-button", () => parseFile(file.id)));
    }

    group.append(actionButton("Delete", "delete-button", () => deleteFile(file.id)));
    actions.append(group);
    filesBody.append(row);
  });
}

function updateOverview(files) {
  const parsedCount = files.filter(
    (file) => file.invoice && typeof file.invoice === "object",
  ).length;
  const pendingCount = files.filter(
    (file) => !file.invoice && file.status !== "completed" && file.status !== "processing",
  ).length;

  document.querySelector("#file-count").textContent = String(files.length);
  document.querySelector("#pending-count").textContent = String(pendingCount);
  document.querySelector("#invoice-count").textContent = String(parsedCount);
}

function renderInvoices(files) {
  const invoices = files.filter(
    (file) => file.invoice && typeof file.invoice === "object",
  );
  invoiceListBody.replaceChildren();
  if (invoices.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.className = "empty-state";
    cell.colSpan = 7;
    cell.textContent = "No parsed invoices yet. Parse an uploaded file to see it here.";
    row.append(cell);
    invoiceListBody.append(row);
    return;
  }

  invoices.forEach((file) => {
    const invoice = file.invoice;
    const row = document.createElement("tr");
    addCell(row, file.id);
    addCell(row, invoice.invoice_number);
    addCell(row, invoice.vendor_name);
    addCell(row, invoice.date);
    const total = addCell(
      row,
      invoice.total == null
        ? "—"
        : `₹${Number(invoice.total).toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`,
    );
    total.className = "invoice-money";
    const statusCell = addCell(row, "");
    appendInvoiceStatus(statusCell, invoice, file.id);
    const actionCell = addCell(row, "", "actions");
    const actions = document.createElement("div");
    actions.className = "action-group";
    actions.append(
      actionButton("View", "", () => viewFile(file.id)),
      actionButton("Re-parse", "secondary-button", () => parseFile(file.id)),
    );
    actionCell.append(actions);
    invoiceListBody.append(row);
  });
}

function statusLabel(status) {
  const labels = {
    completed: "Passed",
    verified: "Manually passed",
    needs_review: "Needs review",
    review: "Needs review",
  };
  return labels[status] || status.replaceAll("_", " ");
}

function appendInvoiceStatus(statusCell, invoice, fileId) {
  const statusClasses = {
    completed: "status-green",
    verified: "status-green",
    needs_review: "status-yellow",
    failed: "status-red",
    processing: "status-yellow",
    pending: "status-yellow",
  };
  const badge = document.createElement("span");
  badge.className = `status-badge ${statusClasses[invoice.status] || "status-yellow"}`;
  badge.textContent = statusLabel(invoice.status);
  statusCell.append(badge);

  if (!["needs_review", "verified"].includes(invoice.status)) return;

  const label = document.createElement("label");
  label.className = "review-checkbox";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = invoice.status === "verified";
  checkbox.setAttribute("aria-label", `Mark invoice ${invoice.invoice_number || fileId} as passed`);
  checkbox.addEventListener("change", () => {
    const reviewed = checkbox.checked;
    checkbox.disabled = true;
    updateInvoiceReview(fileId, reviewed).catch((error) => {
      checkbox.checked = !reviewed;
      errorMessage.textContent = error.message;
      errorMessage.hidden = false;
    }).finally(() => {
      checkbox.disabled = false;
    });
  });
  const text = document.createElement("span");
  text.textContent = "Mark as passed";
  label.append(checkbox, text);
  statusCell.append(label);
}

async function updateInvoiceReview(fileId, reviewed) {
  const file = filesById.get(String(fileId));
  if (!file || !file.invoice) {
    throw new Error("Invoice data is no longer available. Refresh the list and try again.");
  }
  const response = await api(`/invoices/${encodeURIComponent(file.invoice.id)}/review`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reviewed }),
  });
  await loadFiles();
  setBatchNotice(
    response.status === "verified"
      ? "Invoice marked as manually passed."
      : "Invoice returned to needs review.",
  );
}

function showWorkspacePage(page) {
  const showInvoices = page === "invoices";
  filesPage.classList.toggle("hidden", showInvoices);
  invoicesPage.classList.toggle("hidden", !showInvoices);
  filesTab.classList.toggle("active", !showInvoices);
  invoicesTab.classList.toggle("active", showInvoices);
  filesTab.toggleAttribute("aria-current", !showInvoices);
  invoicesTab.toggleAttribute("aria-current", showInvoices);
}

function formatMoney(value) {
  const amount = Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(amount)) {
    return "—";
  }
  return `₹${amount.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

async function uploadFile(event) {
  event.preventDefault();
  const input = document.querySelector("#single-file");
  const file = input.files[0];
  if (!file) throw new Error("Choose a file to upload.");

  const formData = new FormData();
  formData.append("file", file);
  const result = await api("/files", { method: "POST", body: formData });
  input.value = "";
  await loadFiles();
  setBatchNotice(`Uploaded file #${result.id}: ${result.filename}`);
  startPolling();
}

async function uploadBatch(event) {
  event.preventDefault();
  const input = document.querySelector("#batch-files");
  if (input.files.length === 0) throw new Error("Choose at least one file to upload.");

  const formData = new FormData();
  Array.from(input.files).forEach((file) => formData.append("files", file));
  const result = await api("/batch-upload", { method: "POST", body: formData });
  input.value = "";
  await loadFiles();
  setBatchNotice(`Uploaded ${result.total_files} files. Use Parse All Pending to extract their details.`);
  startPolling();
}

async function parseAllFiles() {
  stopPolling();
  try {
    const files = await api("/get_upload_data");
    if (!Array.isArray(files)) throw new Error("The file-list response was not an array.");

    const pendingFiles = files.filter(
      (file) => !file.invoice && file.status !== "completed" && file.status !== "processing",
    );
    const filesToParse = pendingFiles.slice(0, 50);
    const failures = [];
    let completedCount = 0;

    if (filesToParse.length === 0) {
      setBatchNotice("Everything is up to date. Upload a file or refresh the list.");
      return;
    }

    for (const [index, file] of filesToParse.entries()) {
      try {
        setBatchNotice(
          `Parsing file ${index + 1} of ${filesToParse.length}: ${file.filename}`,
          true,
        );

        if (!file.has_extracted_text) {
          const extraction = await api(`/files/${encodeURIComponent(file.id)}/extract`, { method: "POST" });
          if (extraction.status === "no_text_extracted") throw new Error(extraction.note);
        }
        await api(`/files/${encodeURIComponent(file.id)}/parse`, { method: "POST" });
        await loadFiles();
        completedCount += 1;
        setBatchNotice(`Parsed ${completedCount} of ${filesToParse.length} files.`);
      } catch (error) {
        failures.push(`File #${file.id}: ${error.message}`);
      }
    }

    if (failures.length > 0) {
      setBatchNotice(`Parsed ${completedCount} of ${filesToParse.length}; ${failures.length} need attention.`);
      throw new Error(`Some files could not be parsed:\n${failures.join("\n")}`);
    }

    setBatchNotice(`All done — parsed ${completedCount} file(s).`);
  } finally {
    startPolling();
  }
}

async function deepParseFile(fileId) {
  setBatchNotice(`Running Deep Parse (LLM) for file #${fileId}…`, true);
  const result = await api(`/files/${encodeURIComponent(fileId)}/parse?force_llm=true`, {
    method: "POST",
  });
  showInvoice(result.parsed_data, fileId);
  await loadFiles();
  setBatchNotice(`Deep Parse complete for file #${fileId}.`);
}

async function extractFile(fileId) {
  const result = await api(`/files/${encodeURIComponent(fileId)}/extract`, { method: "POST" });
  setBatchNotice(result.status === "no_text_extracted"
    ? result.note
    : `Text extracted from file #${fileId}.`);
  await loadFiles();
}

async function parseFile(fileId) {
  const file = filesById.get(String(fileId));
  if (file && !file.has_extracted_text) {
    const extraction = await api(`/files/${encodeURIComponent(fileId)}/extract`, { method: "POST" });
    if (extraction.status === "no_text_extracted") throw new Error(extraction.note);
  }
  const result = await api(`/files/${encodeURIComponent(fileId)}/parse`, { method: "POST" });
  showInvoice(result.parsed_data, fileId);
  await loadFiles();
}

async function viewFile(fileId) {
  const file = filesById.get(String(fileId)) ?? await api(`/files/${encodeURIComponent(fileId)}`);
  if (file.invoice == null) throw new Error("This invoice hasn't been parsed yet.");
  showInvoice(file.invoice, fileId);
}

async function deleteFile(fileId) {
  try {
    await api(`/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
  } catch (error) {
    if (!error.message.includes("404")) throw error;
  }
  await loadFiles();
  if (resultSection.dataset.fileId === String(fileId)) resultSection.hidden = true;
}

async function downloadInvoices() {
  const button = document.querySelector("#download-excel");
  button.textContent = "Preparing...";
  try {
    const workbook = await api("/invoices/export", { method: "GET", responseType: "blob" });
    const url = URL.createObjectURL(workbook);
    const link = document.createElement("a");
    link.href = url;
    link.download = "invoices.xlsx";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    button.textContent = "Download Excel";
  }
}

function addInvoiceField(fields, label, value) {
  const wrapper = document.createElement("div");
  const term = document.createElement("dt");
  const description = document.createElement("dd");
  term.textContent = label;
  description.textContent = value === null || value === undefined || value === "" ? "—" : String(value);
  wrapper.append(term, description);
  fields.append(wrapper);
}

function showInvoice(invoice, fileId) {
  if (!invoice || typeof invoice !== "object") throw new Error("The parse response did not include invoice data.");

  const fields = document.createElement("dl");
  fields.className = "invoice-fields";
  [
    ["Vendor", invoice.vendor_name], ["GSTIN", invoice.gstin], ["Invoice number", invoice.invoice_number],
    ["Date", invoice.date], ["Order number", invoice.order_number], ["Subtotal", formatMoney(invoice.subtotal)],
    ["Tax", formatMoney(invoice.tax_amount)], ["Total", formatMoney(invoice.total)], ["Address", invoice.address],
  ].forEach(([label, value]) => addInvoiceField(fields, label, value));

  const heading = document.createElement("h3");
  heading.className = "line-items-heading";
  heading.textContent = "Line items";

  const table = document.createElement("table");
  const tableHead = document.createElement("thead");
  const headerRow = document.createElement("tr");
  ["Description", "Quantity", "Unit price", "Amount"].forEach((label) => {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    headerRow.append(cell);
  });
  tableHead.append(headerRow);
  table.append(tableHead);

  const tableBody = document.createElement("tbody");
  const items = Array.isArray(invoice.line_items) ? invoice.line_items : [];
  if (items.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 4;
    cell.className = "empty-state";
    cell.textContent = "No line items returned.";
    row.append(cell);
    tableBody.append(row);
  } else {
    items.forEach((item) => {
      const row = document.createElement("tr");
      addCell(row, item.description);
      addCell(row, item.quantity);
      addCell(row, formatMoney(item.unit_price));
      addCell(row, formatMoney(item.amount));
      tableBody.append(row);
    });
  }
  table.append(tableBody);

  const content = [fields];
  const warnings = Array.isArray(invoice.validation_warnings) ? invoice.validation_warnings : [];
  if (warnings.length > 0 || invoice.status === "needs_review") {
    const notice = document.createElement("p");
    notice.className = "invoice-review";
    notice.textContent = warnings.length > 0
      ? `Please verify: ${warnings.join(" ")}`
      : "Some extracted amounts did not pass arithmetic checks.";
    content.push(notice);
  }
  content.push(heading, table);
  invoiceContent.replaceChildren(...content);
  resultSection.dataset.fileId = String(fileId);
  resultSection.hidden = false;
  resultSection.scrollIntoView({ block: "start" });
}

function startPolling() {
  stopPolling();
  pollInterval = setInterval(async () => {
    if (!mainApp.classList.contains("hidden") && loadingMessage.hidden) {
      try {
        const files = await api("/get_upload_data");
        renderFiles(files);
        const hasPendingFiles = files.some((f) => f.status === "pending" || f.status === "processing");
        if (!hasPendingFiles) stopPolling();
      } catch (e) {
        console.error("Auto-refresh failed:", e);
      }
    }
  }, 5000);
}

function stopPolling() {
  if (pollInterval) {
    clearInterval(pollInterval);
    pollInterval = null;
  }
}

// Event Listeners
document.querySelector("#single-upload-form").addEventListener("submit", (event) => runRequest(() => uploadFile(event)));
document.querySelector("#batch-upload-form").addEventListener("submit", (event) => runRequest(() => uploadBatch(event)));
parseAllButton.addEventListener("click", () => runRequest(parseAllFiles, parseAllButton));
document.querySelector("#refresh-files").addEventListener("click", (event) => runRequest(loadFiles, event.target));
document.querySelector("#download-excel").addEventListener("click", (event) => runRequest(downloadInvoices, event.target));
loginForm.addEventListener("submit", (event) => runRequest(() => handleLogin(event)));
registerForm.addEventListener("submit", (event) => runRequest(() => handleRegister(event)));
authToggle.addEventListener("click", () => {
  const showingLogin = !loginForm.classList.contains("hidden");
  if (showingLogin) {
    loginForm.classList.add("hidden");
    registerForm.classList.remove("hidden");
    authHeading.textContent = "Register";
    authToggle.textContent = "Already have an account? Log in";
  } else {
    showLoginForm();
  }
});
document.querySelector("#logout-button").addEventListener("click", handleLogout);
filesTab.addEventListener("click", () => showWorkspacePage("files"));
invoicesTab.addEventListener("click", () => showWorkspacePage("invoices"));

function init() {
  if (localStorage.getItem("token")) {
    authSection.classList.add("hidden");
    mainApp.classList.remove("hidden");
    showWorkspacePage("files");
    startPolling();
    runRequest(loadFiles);
    return;
  }
  showLoginForm();
  authSection.classList.remove("hidden");
  mainApp.classList.add("hidden");
}

init();
