(function () {
  "use strict";

  const state = {
    repoPath: null,
    result: null,
    view: "dashboard",
    filterCategory: "all",
    selectedFileId: null,
    selectedForCleanup: new Set(),
  };

  const el = {
    content: document.getElementById("content"),
    btnOpen: document.getElementById("btn-open-folder"),
    btnScan: document.getElementById("btn-scan"),
    topbarName: document.getElementById("topbar-repo-name"),
    topbarPath: document.getElementById("topbar-repo-path"),
    sidebarRepo: document.getElementById("sidebar-repo"),
    sidebarScanned: document.getElementById("sidebar-scanned"),
    navItems: Array.from(document.querySelectorAll(".nav-item")),
  };

  const STAGE_LABELS = {
    "scanning-filesystem": "Scanning filesystem",
    "detecting-structure": "Detecting project structure",
    "parsing-source": "Parsing JavaScript / TypeScript",
    "building-graph": "Building dependency graph",
    "analyzing-git-history": "Analyzing Git history",
    "calculating-candidates": "Calculating candidates",
    "running-impact-analysis": "Running impact analysis",
    done: "Done",
  };
  const STAGE_ORDER = Object.keys(STAGE_LABELS);

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[c]);
  }

  function showToast(msg) {
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  // ---------------- Navigation ----------------

  el.navItems.forEach((item) => {
    item.addEventListener("click", () => {
      if (!state.result) return;
      state.view = item.dataset.view;
      el.navItems.forEach((n) => n.classList.toggle("active", n === item));
      render();
    });
  });

  el.btnOpen.addEventListener("click", async () => {
    const folder = await window.orphic.pickFolder();
    if (!folder) return;
    state.repoPath = folder;
    state.result = null;
    el.topbarName.textContent = folder.split(/[\\/]/).pop();
    el.topbarPath.textContent = folder;
    el.sidebarRepo.textContent = folder.split(/[\\/]/).pop();
    el.btnScan.disabled = false;

    const cached = await window.orphic.loadLastResult(folder);
    if (cached) {
      state.result = cached;
      el.sidebarScanned.textContent = "Last scan: " + new Date(cached.scannedAt).toLocaleString();
      render();
    } else {
      renderEmptyOpened();
    }
  });

  el.btnScan.addEventListener("click", () => {
    if (!state.repoPath) return;
    runScan(state.repoPath);
  });

  function renderEmptyOpened() {
    el.content.innerHTML = `
      <div class="empty-state">
        <h2>Ready to scan</h2>
        <p>${escapeHtml(state.repoPath)}</p>
        <button class="btn btn-primary" id="btn-scan-now">Scan Repository</button>
      </div>`;
    document.getElementById("btn-scan-now").addEventListener("click", () => runScan(state.repoPath));
  }

  // ---------------- Scan ----------------

  async function runScan(repoPath) {
    let currentStageIndex = 0;
    el.content.innerHTML = `
      <div class="scan-overlay">
        <div class="scan-card">
          <div id="scan-lines"></div>
          <div class="progress-bar"><div class="progress-bar-fill" id="scan-progress-fill" style="width:0%"></div></div>
        </div>
      </div>`;
    const linesEl = document.getElementById("scan-lines");
    const fillEl = document.getElementById("scan-progress-fill");

    function renderStages(activeStage) {
      const activeIdx = STAGE_ORDER.indexOf(activeStage);
      linesEl.innerHTML = STAGE_ORDER.filter((s) => s !== "done")
        .map((stage, idx) => {
          const label = STAGE_LABELS[stage];
          if (idx < activeIdx) return `<div class="scan-line"><span class="check">✓</span> ${label}</div>`;
          if (idx === activeIdx) return `<div class="scan-line active"><span class="dot"></span> ${label}</div>`;
          return `<div class="scan-line">&nbsp;&nbsp;&nbsp; ${label}</div>`;
        })
        .join("");
      fillEl.style.width = Math.round(((activeIdx + 1) / (STAGE_ORDER.length - 1)) * 100) + "%";
    }
    renderStages(STAGE_ORDER[0]);

    const unsubscribe = window.orphic.onScanProgress((progress) => {
      renderStages(progress.stage);
    });

    try {
      const result = await window.orphic.scan(repoPath);
      state.result = result;
      state.view = "dashboard";
      el.navItems.forEach((n) => n.classList.toggle("active", n.dataset.view === "dashboard"));
      el.sidebarScanned.textContent = "Last scan: " + new Date(result.scannedAt).toLocaleString();
      render();
    } catch (err) {
      el.content.innerHTML = `<div class="empty-state"><h2>Scan failed</h2><p>${escapeHtml(String(err && err.message || err))}</p></div>`;
    } finally {
      unsubscribe();
    }
  }

  // ---------------- Rendering ----------------

  function categoryCounts(result) {
    const counts = {};
    for (const c of result.candidates) counts[c.category] = (counts[c.category] || 0) + 1;
    return counts;
  }

  function render() {
    if (!state.result) return;
    if (state.view === "dashboard") renderDashboard();
    else renderCandidates();
  }

  function renderDashboard() {
    const result = state.result;
    const counts = categoryCounts(result);
    const high = counts["high-confidence"] || 0;
    const review = counts["needs-review"] || 0;
    const protectedCount = counts["protected"] || 0;
    const orphaned = counts["orphaned"] || 0;
    const deprecated = counts["deprecated"] || 0;
    const duplicate = counts["possible-duplicate"] || 0;
    const generated = counts["generated-stale"] || 0;
    const flaggedTotal = result.candidates.length - protectedCount - (result.totalFiles - result.candidates.length);
    const required = result.totalFiles - high - review - orphaned - deprecated - duplicate - generated;

    el.content.innerHTML = `
      <div class="dash">
        <div class="cards-row">
          <div class="card"><span class="card-label">Files Analyzed</span><span class="card-value">${result.totalFiles.toLocaleString()}</span></div>
          <div class="card"><span class="card-label">High Confidence</span><span class="card-value green">${high}</span></div>
          <div class="card"><span class="card-label">Needs Review</span><span class="card-value amber">${review}</span></div>
          <div class="card"><span class="card-label">Probably Required</span><span class="card-value">${Math.max(required, 0).toLocaleString()}</span></div>
        </div>
        <div class="panel">
          <div class="panel-header">
            <h3>Potential Cleanup Candidates</h3>
            <button class="btn btn-primary" id="btn-review">Review Candidates</button>
          </div>
          <div>
            ${categoryRow("delete_outline", "Orphaned", orphaned, "orphaned")}
            ${categoryRow("update_disabled", "Deprecated", deprecated, "deprecated")}
            ${categoryRow("content_copy", "Possible Duplicates", duplicate, "possible-duplicate")}
            ${categoryRow("hourglass_empty", "Generated / Stale", generated, "generated-stale")}
            ${categoryRow("verified", "High Confidence", high, "high-confidence")}
            ${categoryRow("visibility", "Needs Review", review, "needs-review")}
          </div>
        </div>
        <div class="panel">
          <div class="panel-header"><h3>Scan Stats</h3></div>
          <div style="padding:14px 16px; font-family:Consolas,monospace; font-size:12px; color:var(--text-muted); display:flex; flex-direction:column; gap:6px;">
            <div>${result.stats.dependencies} dependency edges resolved</div>
            <div>${result.stats.references} non-import references resolved</div>
            <div>${result.entryPoints.length} entry points detected</div>
            <div>Scan completed in ${(result.stats.scanDurationMs / 1000).toFixed(2)}s</div>
          </div>
        </div>
      </div>`;

    document.getElementById("btn-review").addEventListener("click", () => {
      state.view = "candidates";
      state.filterCategory = "all";
      el.navItems.forEach((n) => n.classList.toggle("active", n.dataset.view === "candidates"));
      render();
    });

    el.content.querySelectorAll(".cat-row").forEach((row) => {
      row.addEventListener("click", () => {
        state.view = "candidates";
        state.filterCategory = row.dataset.cat;
        el.navItems.forEach((n) => n.classList.toggle("active", n.dataset.view === "candidates"));
        render();
      });
    });
  }

  function categoryRow(icon, label, count, catKey) {
    return `<div class="cat-row" data-cat="${catKey}">
      <div class="cat-row-label">${escapeHtml(label)}</div>
      <div class="cat-row-count">${count}</div>
    </div>`;
  }

  const CATEGORY_TABS = [
    ["all", "All"],
    ["high-confidence", "High Confidence"],
    ["needs-review", "Needs Review"],
    ["orphaned", "Orphaned"],
    ["deprecated", "Deprecated"],
    ["possible-duplicate", "Duplicates"],
    ["generated-stale", "Stale"],
  ];

  function renderCandidates() {
    const result = state.result;
    const visible = result.candidates.filter((c) => c.category !== "protected");
    const filtered = visible
      .filter((c) => state.filterCategory === "all" || c.category === state.filterCategory)
      .sort((a, b) => b.unusedConfidence - a.unusedConfidence);

    el.content.innerHTML = `
      <div class="candidates-layout">
        <div class="table-section">
          <div class="filter-tabs">
            ${CATEGORY_TABS.map(([key, label]) => {
              const count = key === "all" ? visible.length : visible.filter((c) => c.category === key).length;
              return `<div class="filter-tab ${state.filterCategory === key ? "active" : ""}" data-cat="${key}">${escapeHtml(label)} (${count})</div>`;
            }).join("")}
          </div>
          <div class="table-header">
            <div></div><div>FILE</div><div>CATEGORY</div><div>CONFIDENCE</div><div>RISK</div><div></div>
          </div>
          <div class="table-body" id="table-body">
            ${filtered.map(rowHtml).join("") || `<div class="no-selection">No candidates in this category.</div>`}
          </div>
        </div>
        <aside class="drawer" id="drawer"></aside>
      </div>`;

    el.content.querySelectorAll(".filter-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        state.filterCategory = tab.dataset.cat;
        render();
      });
    });

    el.content.querySelectorAll(".table-row").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.classList.contains("checkbox")) return;
        state.selectedFileId = row.dataset.id;
        renderDrawer();
        el.content.querySelectorAll(".table-row").forEach((r) => r.classList.toggle("selected", r === row));
      });
      const checkbox = row.querySelector(".checkbox");
      checkbox.addEventListener("click", (e) => {
        e.stopPropagation();
        if (checkbox.checked) state.selectedForCleanup.add(row.dataset.id);
        else state.selectedForCleanup.delete(row.dataset.id);
      });
    });

    if (state.selectedFileId && filtered.some((c) => c.file.id === state.selectedFileId)) {
      renderDrawer();
    } else {
      document.getElementById("drawer").innerHTML = `<div class="no-selection">Select a file to inspect evidence.</div>`;
    }
  }

  function rowHtml(c) {
    const checked = state.selectedForCleanup.has(c.file.id) ? "checked" : "";
    return `
      <div class="table-row" data-id="${c.file.id}">
        <div><input type="checkbox" class="checkbox" ${checked} /></div>
        <div class="file-path" title="${escapeHtml(c.file.path)}">${escapeHtml(c.file.path)}</div>
        <div><span class="badge ${c.category}">${escapeHtml(c.category)}</span></div>
        <div class="confidence-cell">
          <span class="confidence-pct">${c.unusedConfidence}%</span>
          <div class="confidence-bar"><div class="confidence-bar-fill" style="width:${c.unusedConfidence}%"></div></div>
        </div>
        <div class="risk-pill risk-${c.deletionRisk}"><span class="risk-dot"></span>${c.deletionRisk}</div>
        <div></div>
      </div>`;
  }

  function evidenceLabel(e) {
    return e.signal.replace(/-/g, " ");
  }

  function renderDrawer() {
    const c = state.result.candidates.find((x) => x.file.id === state.selectedFileId);
    const drawer = document.getElementById("drawer");
    if (!c) {
      drawer.innerHTML = `<div class="no-selection">Select a file to inspect evidence.</div>`;
      return;
    }
    const dirname = c.file.path.includes("/") ? c.file.path.slice(0, c.file.path.lastIndexOf("/") + 1) : "";
    const basename = c.file.path.slice(dirname.length);

    const evidenceHtml = c.evidence.length
      ? c.evidence.map((e) => {
          const mark = e.direction === "supports-unused" ? "✓" : e.direction === "supports-required" ? "⚠" : "•";
          let detail = "";
          if (e.detail) {
            if (e.detail.messages) detail = e.detail.messages.slice(0, 2).join("; ");
            else if (e.detail.marker) detail = `matched "${e.detail.marker}"`;
            else if (e.detail.reason) detail = `reason: ${e.detail.reason}`;
            else if (e.detail.extension) detail = `Orphic doesn't parse "${e.detail.extension}" files for imports/references — usage was never actually checked.`;
            else if (e.detail.similarity) {
              const pct = `similarity ${(e.detail.similarity * 100).toFixed(1)}%`;
              const of = Array.isArray(e.detail.duplicateOf) && e.detail.duplicateOf.length
                ? ` — duplicate of ${e.detail.duplicateOf.join(", ")}`
                : "";
              detail = pct + of;
            }
          }
          return `<div class="evidence-item ${e.direction}">
            <span class="mark">${mark}</span>
            <div>
              <div>${escapeHtml(evidenceLabel(e))}</div>
              ${detail ? `<div class="evidence-detail">${escapeHtml(detail)}</div>` : ""}
            </div>
          </div>`;
        }).join("")
      : `<div class="evidence-item neutral"><span class="mark">•</span><div>No evidence gathered.</div></div>`;

    const git = c.gitHistory;
    const gitHtml = git && git.isTracked
      ? `<div>Last modified: ${git.lastModified ? new Date(git.lastModified).toLocaleDateString() : "unknown"} (${git.ageInDays}d ago)</div>
         <div>Commits: ${git.commitCount} · Last author: ${escapeHtml(git.lastAuthor || "unknown")}</div>`
      : `<div>Not tracked in Git history.</div>`;

    const impactHtml = c.transitiveImpact && c.transitiveImpact.totalAffectedFiles > 0
      ? `<div class="impact-box">Deleting this file would also orphan <strong>${c.transitiveImpact.totalAffectedFiles}</strong> other file(s).</div>`
      : `<div class="impact-box">No downstream files would be orphaned.</div>`;

    drawer.innerHTML = `
      <div class="drawer-header">
        <div class="folder">${escapeHtml(dirname || "./")}</div>
        <h2>${escapeHtml(basename)}</h2>
      </div>
      <div class="drawer-body">
        <div class="badge-row">
          <span class="badge ${c.category}">${escapeHtml(c.category.toUpperCase())}</span>
          <span class="badge">${c.unusedConfidence}% Unused Confidence</span>
          <span class="badge">${c.deletionRisk} Risk</span>
        </div>
        <div>
          <div class="section-title">Evidence</div>
          ${evidenceHtml}
        </div>
        <div>
          <div class="section-title">Git History</div>
          <div style="font-size:12px; color:var(--text-muted); display:flex; flex-direction:column; gap:4px;">${gitHtml}</div>
        </div>
        <div>
          <div class="section-title">Deletion Impact</div>
          ${impactHtml}
        </div>
      </div>
      <div class="drawer-actions">
        <button class="btn" id="drawer-keep">Keep</button>
        <button class="btn btn-danger" id="drawer-select">${state.selectedForCleanup.has(c.file.id) ? "Deselect" : "Select for cleanup"}</button>
      </div>`;

    document.getElementById("drawer-keep").addEventListener("click", () => {
      state.selectedForCleanup.delete(c.file.id);
      showToast(`Kept ${c.file.path}`);
      renderCandidates();
    });
    document.getElementById("drawer-select").addEventListener("click", () => {
      if (state.selectedForCleanup.has(c.file.id)) state.selectedForCleanup.delete(c.file.id);
      else state.selectedForCleanup.add(c.file.id);
      renderCandidates();
    });
  }

  // ---------------- Cleanup bar ----------------

  function ensureCleanupBar() {
    let bar = document.getElementById("cleanup-bar");
    if (state.selectedForCleanup.size === 0) {
      if (bar) bar.remove();
      return;
    }
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "cleanup-bar";
      bar.style.cssText =
        "position:fixed;bottom:0;left:220px;right:0;background:var(--surface-1);border-top:1px solid var(--border);padding:12px 20px;display:flex;justify-content:space-between;align-items:center;z-index:40;";
      document.body.appendChild(bar);
    }
    bar.innerHTML = `
      <span>${state.selectedForCleanup.size} file(s) selected for cleanup</span>
      <div style="display:flex;gap:8px;">
        <button class="btn" id="cleanup-clear">Clear</button>
        <button class="btn btn-danger" id="cleanup-apply">Delete Selected</button>
      </div>`;
    document.getElementById("cleanup-clear").addEventListener("click", () => {
      state.selectedForCleanup.clear();
      render();
    });
    document.getElementById("cleanup-apply").addEventListener("click", applyCleanup);
  }

  async function applyCleanup() {
    const paths = Array.from(state.selectedForCleanup)
      .map((id) => state.result.candidates.find((c) => c.file.id === id))
      .filter(Boolean)
      .map((c) => c.file.path);
    if (paths.length === 0) return;
    const confirmed = window.confirm(
      `This will delete ${paths.length} file(s). If this folder is a Git repository, the deletion happens on a new branch and your current branch is never touched. Otherwise, Orphic backs up each file first so the deletion can still be undone. Continue?`
    );
    if (!confirmed) return;

    try {
      const result = await window.orphic.applyCleanup(state.repoPath, paths);
      const undoHint =
        result.method === "git"
          ? `Review and merge manually. To undo: switch back to ${result.previousBranch}.`
          : `To undo: run "orphic restore ${result.branchName}" from a terminal in this folder.`;
      showToast(`Deleted ${result.deletedFiles.length} file(s). ${undoHint}`);
      state.selectedForCleanup.clear();
      const refreshed = await window.orphic.loadLastResult(state.repoPath);
      if (refreshed) state.result = refreshed;
      render();
    } catch (err) {
      showToast("Cleanup failed: " + (err && err.message ? err.message : String(err)));
    }
  }

  const originalRender = render;
  render = function () {
    originalRender();
    ensureCleanupBar();
  };
})();
