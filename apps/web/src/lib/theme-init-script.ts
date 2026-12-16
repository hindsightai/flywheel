/** The single localStorage key for the theme; shared with theme-context.tsx so the two can never drift. */
export const THEME_STORAGE_KEY = "flywheel-theme";

/** Runs before paint as the first <body> child so a dark-mode user never sees a light flash. */
export const THEME_INIT_SCRIPT = `
(function () {
  try {
    var saved = localStorage.getItem('${THEME_STORAGE_KEY}');
    var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.classList.toggle('dark', dark);
  } catch (e) {}
})();
`;
