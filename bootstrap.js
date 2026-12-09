"use strict";

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderBootstrapError(error, context) {
  const summary = error && error.message ? error.message : String(error || "Unknown error");
  const stack = error && error.stack ? String(error.stack) : "";
  document.body.innerHTML = `
    <div style="height:100%;padding:10px;box-sizing:border-box;background:#242424;color:#f1f1f1;font-family:'Segoe UI',Tahoma,sans-serif;">
      <div style="background:#353535;border:1px solid #474747;border-radius:4px;padding:8px;margin-bottom:10px;font-size:12px;font-weight:700;color:#d4d4d4;">
        Letterizationerator Bootstrap
      </div>
      <div style="background:#353535;border:1px solid #474747;border-radius:4px;padding:10px;">
        <div style="font-size:12px;font-weight:700;color:#ffb0b0;margin-bottom:8px;">Plugin Load Error</div>
        <div style="font-size:11px;color:#a7a7a7;margin-bottom:10px;">${escapeHtml(context || "Unknown bootstrap failure")}</div>
        <pre style="margin:0;padding:10px;background:#1f1f1f;border:1px solid #5a3c3c;border-radius:4px;color:#ffd3d3;white-space:pre-wrap;word-break:break-word;font-size:11px;line-height:1.35;">${escapeHtml([summary, stack].filter(Boolean).join("\n\n"))}</pre>
      </div>
    </div>
  `;
}

window.addEventListener("error", (event) => {
  renderBootstrapError(event && event.error ? event.error : event, "window error");
});

window.addEventListener("unhandledrejection", (event) => {
  renderBootstrapError(event && event.reason ? event.reason : event, "unhandled promise rejection");
});

try {
  require("./main.js");
} catch (error) {
  renderBootstrapError(error, "require(\"./main.js\") failed");
}
