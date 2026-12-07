// Minimal imitation of Google Forms' client behaviour, for offline browser tests.
// Controls start disabled and "hydrate" after a delay, like the real page.
// ?prefill=1 imitates Google restoring saved progress from an earlier attempt.
if (location.search.includes("prefill")) {
  for (const sel of ['[data-answer-value="X"]', '[role="radio"][data-value="B"]']) {
    document.querySelector(sel)?.setAttribute("aria-checked", "true");
  }
  const about = document.querySelector("textarea");
  if (about) about.value = "left over from last time";
}
setTimeout(() => {
  for (const clear of document.querySelectorAll('[role="button"][data-clear]')) {
    clear.addEventListener("click", () => {
      for (const r of clear.parentElement.querySelectorAll('[role="radio"]')) r.setAttribute("aria-checked", "false");
    });
  }
  for (const el of document.querySelectorAll("[aria-disabled]")) el.setAttribute("aria-disabled", "false");
  for (const el of document.querySelectorAll("input[disabled], textarea[disabled]")) el.disabled = false;

  for (const radio of document.querySelectorAll('[role="radio"]')) {
    radio.addEventListener("click", () => {
      const group = radio.closest('[role="radiogroup"]');
      for (const r of group.querySelectorAll('[role="radio"]')) r.setAttribute("aria-checked", "false");
      setTimeout(() => radio.setAttribute("aria-checked", "true"), 50); // async, like Google
    });
  }
  for (const box of document.querySelectorAll('[role="checkbox"]')) {
    box.addEventListener("click", () => {
      const next = box.getAttribute("aria-checked") === "true" ? "false" : "true";
      setTimeout(() => box.setAttribute("aria-checked", next), 50);
    });
  }
  for (const list of document.querySelectorAll('[role="listbox"]')) {
    list.addEventListener("click", () => {
      const popup = document.createElement("div");
      popup.setAttribute("role", "presentation");
      for (const value of JSON.parse(list.dataset.options)) {
        const opt = document.createElement("div");
        opt.setAttribute("role", "option");
        opt.dataset.value = value;
        opt.textContent = value;
        opt.addEventListener("click", (event) => {
          event.stopPropagation();
          list.dataset.selected = value;
          // Like Google: the closed listbox shows the selected option element.
          list.innerHTML = `<div role="option" data-value="${value}" aria-selected="true">${value}</div>`;
          popup.remove();
        });
        popup.appendChild(opt);
      }
      // Like Google: the popup lives inside the same question container.
      list.parentElement.appendChild(popup);
    });
  }
  for (const btn of document.querySelectorAll('[role="button"][data-href]')) {
    btn.addEventListener("click", () => {
      const error = btn.dataset.error;
      if (error) {
        document.querySelector('[role="alert"]').textContent = error;
        return;
      }
      setTimeout(() => {
        location.href = btn.dataset.href;
      }, 200);
    });
  }
}, 400);
