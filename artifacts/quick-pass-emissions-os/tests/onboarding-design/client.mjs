// Browser fixture only. No persistent browser storage or credentials in URLs.
const pages = {
  account: "Account verification",
  profile: "Business details",
  station: "Station ownership",
  hours: "Hours and holidays",
  pricing: "Emissions pricing",
  team: "Employees and invitations",
  pay: "Pay and commission",
  billing: "Dealer billing",
  stock: "Certificate inventory",
  history: "Historical reports",
  gcaf: "GCAF eligibility",
  review: "Review workspace",
};
const days = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const field = (title, type = "text", optional = false) => ({
  title,
  type,
  optional,
});
const choice = (title, values) => ({ ...field(title, "select"), values });
const amount = (title, optional = false) => field(title, "number", optional);
const account = {
  email: field("Email", "email"),
  password: field("Password", "password"),
};
const token = field("Private inbox code", "password");
const factor = field("Authenticator or recovery code", "password");
const screens = {
  profile: [
    "These details identify the business on new documents.",
    {
      name: field("Business name"),
      address: field("Business address"),
      email: field("Contact email", "email"),
      phone: field("Phone", "tel"),
      theme: choice("Brand palette", {
        harbor: "Harbor",
        forest: "Forest",
        plum: "Plum",
      }),
    },
  ],
  station: [
    "An independent reviewer must verify your station. You can continue setup while you wait. No existing station can be transferred here.",
    { name: field("Station name"), number: field("Georgia station number") },
  ],
  hours: [
    "Enter Eastern times. Leave both times blank for closed days. Separate holiday dates with commas.",
    { holidays: field("Holiday closures (YYYY-MM-DD)", "text", true) },
  ],
  pricing: [
    "Used for estimates on paid inspections. This does not create a payment.",
    { priceCents: amount("Price in cents") },
  ],
  team: [
    "An inspector is a staff record without login or approved pay. You can invite an existing verified manager separately after activation.",
    {
      inspector: field("Inspector name", "text", true),
      manager: field("Station manager email", "email", true),
    },
  ],
  pay: [
    "This is a business template. Individual compensation requires a separate approval.",
    {
      amountCents: amount("Daily base in cents"),
      eligible: field("Use personal commission", "checkbox"),
      threshold: amount("Daily test threshold"),
      rateCents: amount("Cents per extra test"),
    },
  ],
  billing: [
    "Applies to new agreements and invoices. Use whole cents and basis points.",
    {
      prefix: field("Invoice prefix"),
      unitCents: amount("Service rate in cents"),
      termsDays: amount("Days after issue"),
      taxBps: amount("Tax in basis points"),
    },
  ],
  stock: [
    "The observed count stays in setup until a separate physical reconciliation. It creates no opening balance.",
    {
      observed: amount("Observed certificates", true),
      minimumOrder: amount("Minimum purchase (at least 300)"),
      reorderPoint: amount("Reorder at"),
      leadDays: amount("Delivery days"),
      windowDays: amount("Usage window (7–90 days)"),
    },
  ],
  history: [
    "Manual CSV imports need separate station approval, source preview, conflict review and owner confirmation. Setup never imports data.",
    {
      option: choice("Import plan", {
        MANUAL: "Prepare a manual report",
        LATER: "Start without history",
      }),
    },
  ],
  gcaf: [
    "Live access is disabled. A station claim does not authorize a provider connection. No credentials are collected.",
    {
      option: choice("Connection plan", {
        OFFLINE: "Stay offline",
        REQUEST_REVIEW: "Record interest in an eligibility review",
      }),
    },
  ],
};
const $ = (s) => document.querySelector(s);
const root = $("#step");
const add = (parent, tag, text, cls) => {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  parent.append(el);
  return el;
};
const actions = (parent) => add(parent, "div", null, "buttons");
let busy = false;
async function send(action, data = {}) {
  const r = await fetch("/api/workspace", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, ...data }),
  });
  if (!r.ok) throw Error();
  return (await r.json()).value;
}
async function run(work) {
  if (busy) return;
  busy = true;
  $("#error").textContent = "";
  const controls = document.querySelectorAll("button");
  controls.forEach((b) => (b.disabled = true));
  try {
    await work();
  } catch {
    $("#error").textContent =
      "Unable to continue. Check your entries and access, or reload for the latest saved step.";
  } finally {
    busy = false;
    controls.forEach((b) => (b.disabled = false));
  }
}
function button(parent, title, work, primary = false) {
  const b = add(parent, "button", title, primary ? "" : "secondary");
  b.type = "button";
  b.onclick = () => run(work);
}
function page(k, title, lead) {
  root.replaceChildren();
  $("#error").textContent = "";
  const keys = Object.keys(pages),
    n = keys.indexOf(k) + 1;
  $("progress").value = n;
  $("#counter").textContent = "Step " + n + " of 12";
  $("h1").textContent = title ?? pages[k];
  $("h1").focus();
  $("#lead").textContent = lead;
  $("ol").replaceChildren();
  for (const id of keys) {
    const item = add($("ol"), "li", pages[id]);
    if (id === k) item.setAttribute("aria-current", "step");
  }
}
function control(form, k, f, v) {
  const label = add(form, "label", f.title);
  const el = add(label, f.values ? "select" : "input");
  el.name = k;
  if (f.values) {
    add(el, "option", "Choose…").value = "";
    for (const [value, title] of Object.entries(f.values))
      add(el, "option", title).value = value;
  } else el.type = f.type;
  if (f.type === "number") {
    el.min = 0;
    el.step = 1;
  }
  if (f.type === "password") el.autocomplete = "off";
  if (f.type === "checkbox") el.checked = !!v;
  else if (v != null) el.value = v;
  el.required = !f.optional && f.type !== "checkbox";
  return el;
}
function form(fields, title, submit, initial = {}, calendar = false) {
  const f = add(root, "form");
  f.method = "post";
  if (calendar)
    days.forEach((d, i) => {
      const row = add(f, "div", null, "row");
      control(
        row,
        "start" + i,
        field(d + " opens", "time", true),
        initial.week?.[i]?.[0],
      );
      control(
        row,
        "end" + i,
        field(d + " closes", "time", true),
        initial.week?.[i]?.[1],
      );
    });
  for (const [k, s] of Object.entries(fields)) control(f, k, s, initial[k]);
  const footer = actions(f);
  add(footer, "button", title).type = "submit";
  f.onsubmit = (e) => {
    e.preventDefault();
    return run(() => {
      const values = Object.fromEntries(new FormData(f));
      for (const [k, s] of Object.entries(fields)) {
        if (s.type === "checkbox") values[k] = !!values[k];
        if (s.optional && values[k] === "") values[k] = null;
        if (s.type === "number" && values[k] !== null)
          values[k] = Number(values[k]);
      }
      return submit(values);
    });
  };
  return footer;
}
function signin(newOwner = false) {
  page(
    "account",
    newOwner ? "Create owner account" : "Sign in",
    "This private preview accepts synthetic invitations only.",
  );
  const fields = newOwner
    ? { name: field("Your name"), ...account, token }
    : account;
  const footer = form(
    fields,
    newOwner ? "Create account" : "Sign in",
    async (v) => {
      if (newOwner) await send("register", v);
      await send("login", { email: v.email, password: v.password });
      await load();
    },
  );
  button(footer, newOwner ? "Use existing account" : "Use invitation", () =>
    signin(!newOwner),
  );
  if (!newOwner)
    button(footer, "Recover account", () => {
      page(
        "account",
        "Account recovery",
        "Use the private code and your second factor.",
      );
      form({ email: account.email }, "Request reset", async (v) => {
        await send("resetStart", v);
        page(
          "account",
          "Reset password",
          "If eligible, check your private inbox.",
        );
        form(
          { token, password: field("New password", "password"), code: factor },
          "Reset password",
          async (v) => {
            await send("reset", v);
            signin();
          },
        );
      });
    });
}
function verify() {
  form({ code: factor }, "Confirm authenticator", async (v) => {
    const codes = await send("verify", v);
    if (!codes) return load();
    page(
      "account",
      "Save recovery codes",
      "Store these single-use codes privately. They will not appear again.",
    );
    add(root, "pre", codes.join("\n"));
    button(actions(root), "I saved my codes", load, true);
  });
}
async function load() {
  const user = await send("view");
  $("#exit").hidden = user.stage === "login";
  if (user.stage === "login") return signin();
  if (user.stage === "verify") {
    page(
      "account",
      "Verify your email",
      "Request a code from the private test mailbox.",
    );
    button(root, "Send code", async () => {
      await send("verifyStart");
      $("#lead").textContent = "Check your private inbox.";
    });
    form({ token }, "Verify email", async (v) => {
      await send("verifyEmail", v);
      await load();
    });
    return;
  }
  if (user.stage === "challenge" || user.stage === "enroll") {
    page(
      "account",
      "Secure your account",
      "Use an authenticator app to confirm your identity.",
    );
    if (user.stage === "challenge") return verify();
    form({ password: account.password }, "Get setup key", async (v) => {
      const uri = await send("begin", v);
      root.replaceChildren();
      add(root, "pre", new URL(uri).searchParams.get("secret"));
      verify();
    });
    return;
  }
  if (user.stage !== "ready")
    return page(
      "account",
      "Owner access required",
      "Platform accounts cannot enroll customers here.",
    );
  const drafts = await send("mine");
  if (drafts.length === 1 && !user.choices.length) return show(drafts[0].id);
  page(
    "account",
    "Your workspaces",
    "Resume setup or select an existing business. Current locations do not require setup.",
  );
  for (const d of drafts)
    button(
      actions(root),
      d.mode +
        " · " +
        (d.state === "ACTIVE" ? "Open setup summary" : "Resume setup") +
        " · " +
        d.id.slice(0, 8),
      () => show(d.id),
    );
  for (const c of user.choices)
    button(actions(root), c.business + " / " + c.station, async () => {
      await send("switch", {
        memberId: c.memberId,
        stationId: c.stationId,
        nonce: user.nonce,
      });
      await load();
    });
  if (
    user.selected?.role === "OWNER" &&
    !drafts.some((d) => d.state === "SETUP")
  ) {
    add(root, "h2", "Additional business");
    const request = crypto.randomUUID();
    form({ code: factor }, "Start another workspace", async (v) =>
      show(await send("additional", { ...v, request, nonce: user.nonce })),
    );
  }
}
function answer(k, v) {
  if (k === "pay")
    return {
      ...v,
      kind: "DAILY",
      scheduledDaysPerWeek: null,
      scheduledMinutesPerDay: null,
      volumeThreshold: null,
      volumeIncreaseCents: null,
    };
  if (k === "history" || k === "gcaf") return v.option;
  if (k === "hours")
    return {
      week: days.map((d, i) =>
        v["start" + i] || v["end" + i] ? [v["start" + i], v["end" + i]] : null,
      ),
      holidays: v.holidays ? v.holidays.split(",").map((s) => s.trim()) : [],
    };
  return v;
}
function format(k, v) {
  if (v == null) return "Deferred";
  const fields = screens[k][1];
  if (typeof v === "string") return fields.option.values[v];
  const lines = Object.entries(fields)
    .filter(([key]) => v[key] != null)
    .map(([key, f]) => f.title + " · " + String(v[key]));
  if (k === "hours")
    lines.unshift(
      ...days.map((d, i) => d + " · " + (v.week[i]?.join("–") ?? "Closed")),
    );
  return lines.join("\n");
}
async function show(id, requested) {
  const d = await send("resume", { id });
  const active = d.state === "ACTIVE";
  const k = requested ?? d.step;
  const pointer = { id, version: d.version };
  if (k !== "review") {
    const [lead, fields] = screens[k];
    page(
      k,
      pages[k],
      k === "profile" && d.station
        ? lead + " Saving a change requires a new station review."
        : lead,
    );
    if (d.station)
      add(
        root,
        "aside",
        d.station.name + " · " + d.station.state.toLowerCase(),
      );
    const initial = d.answers[k] ?? {};
    const footer = form(
      active ? { ...fields, code: factor } : fields,
      active ? "Approve item" : "Save and continue",
      async ({ code, ...values }) => {
        await send(active ? "later" : "save", {
          ...pointer,
          section: k,
          value: answer(k, values),
          code,
        });
        await show(id);
      },
      typeof initial === "string" ? { option: initial } : initial,
      k === "hours",
    );
    if (!active && k !== "profile" && k !== "station")
      button(footer, "Skip for now", async () => {
        await send("save", { ...pointer, section: k, value: null });
        await show(id);
      });
    if (requested) button(footer, "Cancel", () => show(id));
    else if (k !== "profile") {
      const keys = Object.keys(screens);
      button(footer, "Back", () => show(id, keys[keys.indexOf(k) - 1]));
    }
    return;
  }
  page(
    k,
    active ? "Workspace ready" : pages[k],
    active
      ? "Your " +
          d.mode.toLowerCase() +
          " workspace is active. Complete deferred items here. Use Business settings to enable new features or revise policies."
      : "Check the saved decisions before approval. You can finish optional items later.",
  );
  add(root, "aside", d.station.name + " · " + d.station.state.toLowerCase());
  for (const [key] of Object.entries(screens)) {
    const details = add(root, "details");
    const value = d.answers[key];
    add(details, "summary", pages[key] + (value == null ? " · Deferred" : ""));
    add(details, "p", format(key, value));
    if (!active || value === null)
      button(
        details,
        active ? "Complete " + pages[key] : "Edit " + pages[key],
        () => show(id, key),
      );
  }
  if (active) {
    const user = await send("view");
    const station = user.choices.find((s) => s.stationId === d.stationId);
    if (station && d.answers.team?.manager) {
      add(root, "h2", "Station manager invitation");
      add(
        root,
        "p",
        d.answers.team.manager +
          " · Requires an existing verified account. No payroll or billing access.",
      );
      form({ code: factor }, "Invite station manager", async ({ code }) => {
        const nonce = await send("switch", {
          memberId: station.memberId,
          stationId: station.stationId,
          nonce: user.nonce,
        });
        await send("invite", {
          nonce,
          role: "STATION",
          email: d.answers.team.manager,
          code,
        });
        await show(id);
        add(
          root,
          "aside",
          "Invitation requested. Only eligible accounts receive it.",
        );
      });
    }
    button(actions(root), "View workspaces", load);
  } else if (d.station.state !== "VERIFIED") {
    add(
      root,
      "p",
      "Approval is required. If rejected or expired, edit the station and submit a new claim.",
    );
    button(actions(root), "Refresh verification", () => show(id), true);
  } else {
    add(
      root,
      "p",
      "Approval starts a " +
        (d.mode === "DEMO" ? "one-day demo" : "14-day trial") +
        ". No payment method or live connection will be created.",
    );
    form({ code: factor }, "Approve and create workspace", async (v) => {
      await send("activate", { ...pointer, ...v, confirm: true });
      await show(id);
    });
  }
}
$("#exit").onclick = () =>
  run(async () => {
    await send("logout");
    await load();
  });
run(load);
