// Waitlist banner + dialog. All text goes through textContent; nothing from the server is rendered as HTML.

const DISMISS_DAYS = 14;
const safeStore = {
  get(k, d) {
    try {
      const v = localStorage.getItem(`devpulse:${k}`);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(`devpulse:${k}`, JSON.stringify(v));
    } catch {
      /* ignore */
    }
  },
};

export function createWaitlist({ getStrings, getLang, getFavTechs }) {
  const dialog = document.getElementById("waitlist");
  const form = dialog.querySelector("form");
  const msg = dialog.querySelector(".wl-msg");
  const submit = dialog.querySelector("#wl-submit");
  let mode = "join"; // join | leave
  let source = "home";
  let openedAt = 0;
  let sending = false;
  const choice = { channel: "whatsapp", audience: "personal" };

  const s = () => getStrings().wl;

  function renderChoices(name, options) {
    const box = dialog.querySelector(`.seg-choice[data-name="${name}"]`);
    box.replaceChildren(
      ...Object.entries(options).map(([value, label]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.setAttribute("aria-pressed", String(choice[name] === value));
        b.addEventListener("click", () => {
          choice[name] = value;
          renderChoices(name, options);
        });
        return b;
      }),
    );
  }

  function renderDialog() {
    const t = s();
    dialog.querySelector("#wl-title").textContent = mode === "join" ? t.title : t.leaveTitle;
    dialog.querySelector("#wl-intro").textContent = mode === "join" ? t.intro : "";
    dialog.querySelector("#wl-email-label").textContent = t.email;
    dialog.querySelector("#wl-channel-label").textContent = t.channel;
    dialog.querySelector("#wl-audience-label").textContent = t.audience;
    dialog.querySelector("#wl-consent").textContent = t.consent;
    dialog.querySelector("#wl-techs").textContent = t.techsNote(getFavTechs().length);
    dialog.querySelector("#wl-close").textContent = t.back;
    dialog.querySelector("#wl-mode").textContent = mode === "join" ? t.leaveLink : t.title;
    submit.textContent = sending ? t.sending : mode === "join" ? t.submit : t.leaveSubmit;
    dialog.querySelectorAll(".wl-join-only").forEach((el) => (el.hidden = mode !== "join"));
    renderChoices("channel", t.channels);
    renderChoices("audience", t.audiences);
  }

  function open(from) {
    source = from;
    mode = "join";
    msg.textContent = "";
    msg.className = "wl-msg";
    form.reset();
    openedAt = Date.now();
    renderDialog();
    if (!dialog.open) dialog.showModal();
    form.email.focus();
  }

  dialog.querySelector("#wl-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.querySelector("#wl-mode").addEventListener("click", () => {
    mode = mode === "join" ? "leave" : "join";
    msg.textContent = "";
    renderDialog();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sending) return;
    const t = s();
    const email = form.email.value.trim();
    const fail = (text) => {
      msg.textContent = text;
      msg.className = "wl-msg error";
    };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(t.errEmail);
    if (mode === "join" && !form.consent.checked) return fail(t.errConsent);

    sending = true;
    renderDialog();
    try {
      const r = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: mode,
          email,
          channel: choice.channel,
          audience: choice.audience,
          techs: getFavTechs(),
          lang: getLang(),
          source,
          consent: form.consent.checked,
          website: form.website.value,
          elapsedMs: Date.now() - openedAt,
        }),
      });
      if (r.status === 429) return fail(t.errRate);
      if (r.status === 400) return fail(t.errEmail);
      if (!r.ok) return fail(t.errGeneric);
      msg.textContent = mode === "join" ? t.done : t.leaveDone;
      msg.className = "wl-msg success";
      safeStore.set("waitlist", mode === "join" ? "joined" : null);
      form.reset();
      onChange?.();
    } catch {
      fail(t.errGeneric);
    } finally {
      sending = false;
      submit.textContent = mode === "join" ? t.submit : t.leaveSubmit;
    }
  });

  let onChange = null;

  /** The banner shown in the page (hidden after joining or for a while after dismissing). */
  function banner(from) {
    if (safeStore.get("waitlist", null) === "joined") return null;
    const dismissed = safeStore.get("waitlistDismissedAt", 0);
    if (dismissed && Date.now() - dismissed < DISMISS_DAYS * 86_400_000) return null;

    const t = s();
    const box = document.createElement("aside");
    box.className = "wl-banner";
    const icon = Object.assign(document.createElement("div"), { className: "wl-icon" });
    icon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>'; // static markup
    icon.setAttribute("aria-hidden", "true");
    const text = document.createElement("div");
    text.className = "wl-text";
    text.append(
      Object.assign(document.createElement("strong"), { textContent: t.bannerTitle }),
      Object.assign(document.createElement("p"), { textContent: t.bannerText }),
    );
    const cta = Object.assign(document.createElement("button"), { type: "button", className: "btn-primary", textContent: t.bannerCta });
    cta.addEventListener("click", () => open(from));
    const close = Object.assign(document.createElement("button"), { type: "button", className: "wl-dismiss", textContent: "×" });
    close.setAttribute("aria-label", t.dismiss);
    close.addEventListener("click", () => {
      safeStore.set("waitlistDismissedAt", Date.now());
      box.remove();
    });
    box.append(icon, text, cta, close);
    return box;
  }

  return {
    banner,
    open,
    refresh: () => dialog.open && renderDialog(),
    onChange: (fn) => (onChange = fn),
  };
}
