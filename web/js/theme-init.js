// Loaded synchronously in <head> so the saved theme applies before first paint (no flash).
try {
  const t = JSON.parse(localStorage.getItem("devpulse:theme") || '"system"');
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
} catch {
  /* storage blocked: follow the system theme */
}
