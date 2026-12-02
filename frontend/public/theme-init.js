(() => {
  try {
    const storedTheme = window.localStorage.getItem("icedr.ui.themeMode");
    const theme =
      storedTheme === "dark" || storedTheme === "light"
        ? storedTheme
        : window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    const storedLocale = window.localStorage.getItem("icedr.ui.locale");
    const lang =
      storedLocale === "zh" ||
      (storedLocale && storedLocale.toLowerCase().startsWith("zh"))
        ? "zh-CN"
        : storedLocale === "en"
          ? "en"
          : navigator.language &&
              navigator.language.toLowerCase().startsWith("zh")
            ? "zh-CN"
            : "en";
    document.documentElement.lang = lang;
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.classList.toggle("light", theme === "light");
    document.documentElement.style.colorScheme = theme;
  } catch {
    document.documentElement.dataset.theme = "light";
    document.documentElement.classList.add("light");
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "light";
  }
})();
