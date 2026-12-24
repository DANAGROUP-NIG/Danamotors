export const themeKey = "DanaMotors_theme";

// Run before the first paint. Only the app's fixed storage keys enter this script.
export const themeBootstrap = `(function () {
  try {
    var theme = localStorage.getItem("${themeKey}");
    if (theme === "dark" || (theme === null && localStorage.getItem("DanaMotors_finance_dark") === "true")) {
      document.documentElement.dataset.theme = "dark";
    }
  } catch {}
})();`;
