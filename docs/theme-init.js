(function () {
  try {
    var params = new URLSearchParams(window.location.search);
    var rawId = (params.get("id") || "").trim();
    var m = !rawId ? (params.get("api") || "").match(/\/s\/([A-Za-z0-9_-]+)\/exec$/) : null;
    var scope = /^AKfycb[A-Za-z0-9_-]{20,120}$/.test(rawId) ? rawId : m ? m[1] : "default";
    var scopedKey = "cvsu_att:" + scope + ":theme";
    var saved = localStorage.getItem(scopedKey) || localStorage.getItem("cvsu_att_theme_v1") || "";
    var prefersDark =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    var theme = saved === "dark" || saved === "light" ? saved : prefersDark ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", theme);
  } catch (e) {}
})();
