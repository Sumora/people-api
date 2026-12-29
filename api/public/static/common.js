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
  const clear = () => {
    say.textContent = "";
    field.removeAttribute("aria-invalid");
  };
  field.addEventListener("input", clear);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.getAttribute("aria-disabled") === "true") return;
    button.setAttribute("aria-disabled", "true");
    clear();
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

/** A copy button under every block of code. */
for (const box of document.querySelectorAll("[data-copy]")) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "link copy";
  button.textContent = "Copy";
  button.setAttribute("aria-live", "polite");
  button.addEventListener("click", () => copy(button, box.querySelector("code").textContent));
  box.append(button);
}

/** Shows one of the six ways at a time, with a row of words to choose, and puts in the question that is picked. */
for (const ways of document.querySelectorAll("[data-ways]")) {
  const all = [...ways.querySelectorAll("[data-one]")];
  const row = document.createElement("div");
  row.className = "words";
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Pick a language or a program");
  const buttons = all.map((one) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = one.querySelector("h3").textContent;
    b.addEventListener("click", () => show(one));
    row.append(b);
    return b;
  });
  const questions = ways.querySelector("[data-questions]");
  const room = all[0].parentElement;
  // All six lie on top of each other, and the room under them grows and shrinks slowly.
  const measure = () => (room.style.height = `${ways.querySelector("[data-on]").offsetHeight}px`);
  const show = (now) => {
    all.forEach((one, i) => (one.toggleAttribute("data-on", one === now), buttons[i].setAttribute("aria-pressed", String(one === now))));
    // An MCP server has all three questions in it, so there is nothing to pick.
    questions.classList.toggle("off", !now.querySelector("[data-question]"));
    measure();
  };
  questions.hidden = false;
  questions.addEventListener("click", (event) => {
    const picked = event.target.closest("[data-ask]");
    if (!picked) return;
    for (const b of questions.children) b.setAttribute("aria-pressed", String(b === picked));
    for (const spot of ways.querySelectorAll("[data-question]")) spot.textContent = picked.dataset.ask;
  });
  ways.prepend(row);
  ways.classList.add("is-ready");
  show(all[0]);
  new ResizeObserver(measure).observe(ways);
}
