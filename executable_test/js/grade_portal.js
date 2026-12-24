/**
 * Grade Consultation Portal Companion (executable_test/js/grade_portal.js)
 * Stores instructor's own Grade Portal Deployment ID locally (never committed to Git)
 * and builds shareable Student & Instructor Admin links pointing to docs/grades/.
 */
(function () {
  const STORAGE_ID_KEY = "cvsu_grade_portal_deployment_id_v1";
  const STORAGE_BASE_KEY = "cvsu_grade_portal_base_url_v1";
  const DEFAULT_BASE_URL = "https://drinkboooz.github.io/cvsu-generators/grades/";
  const DEPLOY_ID_RE = /^[A-Za-z0-9_-]{20,}$/;
  const EXEC_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/([A-Za-z0-9_-]{20,})\/exec(?:\?.*)?$/;

  function el(id) {
    return document.getElementById(id);
  }

  function extractDeploymentId(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    const m = trimmed.match(EXEC_URL_RE);
    if (m) return m[1];
    if (DEPLOY_ID_RE.test(trimmed)) return trimmed;
    return "";
  }

  function normalizeBaseUrl(raw) {
    const trimmed = String(raw || "").trim() || DEFAULT_BASE_URL;
    return trimmed.endsWith("/") ? trimmed : trimmed + "/";
  }

  function refreshGradePortalLinks(silent) {
    const input = el("gradePortalDeployInput");
    const baseInput = el("gradePortalBaseUrlInput");
    const linksBox = el("gradePortalLinksBox");
    const statusEl = el("gradePortalStatusMsg");
    if (!input || !linksBox) return;

    const deployId = extractDeploymentId(input.value);
    const baseUrl = normalizeBaseUrl(baseInput ? baseInput.value : DEFAULT_BASE_URL);

    try {
      if (baseInput && baseInput.value.trim()) {
        localStorage.setItem(STORAGE_BASE_KEY, baseUrl);
      }
    } catch (e) {}

    if (!deployId) {
      linksBox.classList.add("d-none");
      if (statusEl) {
        statusEl.textContent = input.value.trim()
          ? "Enter a valid Apps Script Deployment ID or /exec Web App URL."
          : "Paste your Grade Portal Deployment ID or /exec URL to generate shareable links.";
      }
      return;
    }

    try {
      localStorage.setItem(STORAGE_ID_KEY, deployId);
    } catch (e) {}

    const studentUrl = `${baseUrl}?id=${encodeURIComponent(deployId)}`;
    const adminUrl = `${baseUrl}?id=${encodeURIComponent(deployId)}&admin=1`;

    const studentOut = el("gradePortalStudentLinkOut");
    const adminOut = el("gradePortalAdminLinkOut");
    if (studentOut) studentOut.value = studentUrl;
    if (adminOut) adminOut.value = adminUrl;
    linksBox.classList.remove("d-none");

    if (statusEl) {
      statusEl.textContent = "Links ready. Open the Admin link to import generated grading sheets and stamp signatures.";
    }
    if (!silent && typeof window.showToast === "function") {
      window.showToast("Grade Consultation Portal links updated.", "success");
    }
  }

  function copyGradePortalLink(inputId, label) {
    const node = el(inputId);
    if (!node || !node.value) return;
    const text = node.value;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => {
          if (typeof window.showToast === "function") {
            window.showToast(`Copied ${label}.`, "success");
          }
        },
        () => {}
      );
    } else {
      node.select();
      document.execCommand("copy");
      if (typeof window.showToast === "function") {
        window.showToast(`Copied ${label}.`, "success");
      }
    }
  }

  function openGradePortalLink(inputId) {
    const node = el(inputId);
    if (!node || !node.value) return;
    window.open(node.value, "_blank", "noopener,noreferrer");
  }

  function initGradePortalCompanion() {
    const input = el("gradePortalDeployInput");
    const baseInput = el("gradePortalBaseUrlInput");
    if (!input) return;

    try {
      const savedBase = localStorage.getItem(STORAGE_BASE_KEY);
      if (baseInput && savedBase) baseInput.value = savedBase;
      const savedId = localStorage.getItem(STORAGE_ID_KEY);
      if (savedId) {
        input.value = savedId;
        refreshGradePortalLinks(true);
      }
    } catch (e) {}
  }

  window.refreshGradePortalLinks = refreshGradePortalLinks;
  window.copyGradePortalLink = copyGradePortalLink;
  window.openGradePortalLink = openGradePortalLink;
  document.addEventListener("DOMContentLoaded", initGradePortalCompanion);
})();
