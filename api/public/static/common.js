// Shared by the pages. No libraries, nothing from other servers.
export const $ = (id) => document.getElementById(id);

/** Asks our own API. Gives the answer, or throws an Error with a sentence for people. */
export async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body && JSON.stringify(body) });
  } catch {
    throw new Error("We cannot be reached. Are you online?");
  }
  const said = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(said.message || "That did not work. Please try again."), { status: res.status });
  return said;
}

/** Runs a form's work: one at a time, trouble goes into the line under the field. */
export function onSubmit(form, say, field, work) {
  const button = form.querySelector("button[type=submit]");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.getAttribute("aria-disabled") === "true") return;
    button.setAttribute("aria-disabled", "true");
    say.textContent = "";
    field.removeAttribute("aria-invalid");
    try {
      await work();
    } catch (e) {
      say.textContent = e.message;
      if (e.status === 400) field.setAttribute("aria-invalid", "true");
      field.focus();
    } finally {
      button.removeAttribute("aria-disabled");
    }
  });
}

export async function copy(button, text) {
  const before = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Select it and copy by hand";
  }
  setTimeout(() => (button.textContent = before), 2000);
}

/** A copy button on every block of code. */
for (const box of document.querySelectorAll("[data-copy]")) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "copy";
  button.textContent = "Copy";
  button.setAttribute("aria-live", "polite");
  button.addEventListener("click", () => copy(button, box.querySelector("code").textContent));
  box.prepend(button);
}

/** Shows one of the six ways at a time, with a row of buttons to choose, and puts in the question that is picked. */
for (const ways of document.querySelectorAll("[data-ways]")) {
  const all = [...ways.querySelectorAll("[data-way]")];
  const row = document.createElement("div");
  row.className = "pick";
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Pick a language or a program");
  const buttons = all.map((way) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = way.querySelector("h3").textContent;
    b.addEventListener("click", () => show(way));
    row.append(b);
    return b;
  });
  const questions = ways.querySelector("[data-questions]");
  const show = (one) => {
    all.forEach((way, i) => ((way.hidden = way !== one), buttons[i].setAttribute("aria-pressed", String(way === one))));
    // An MCP server has all three questions in it, so there is nothing to pick.
    questions.hidden = !one.querySelector("[data-question]");
  };
  questions.addEventListener("click", (event) => {
    const picked = event.target.closest("[data-ask]");
    if (!picked) return;
    for (const b of questions.children) b.setAttribute("aria-pressed", String(b === picked));
    for (const spot of ways.querySelectorAll("[data-question]")) spot.textContent = picked.dataset.ask;
  });
  questions.before(row);
  ways.classList.add("is-ready");
  show(all[0]);
}
