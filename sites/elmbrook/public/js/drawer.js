// The assistant's drawer: opened from "Ask the assistant" in the app bar, closed with its
// Close button or Escape. Focus goes to the chat on opening and back to the button on closing.
const drawer = document.querySelector("#assistant-drawer");
const toggle = document.querySelector("#assistant-toggle");

function setOpen(open, { focus = true } = {}) {
  drawer.dataset.open = String(open);
  toggle.setAttribute("aria-expanded", String(open));
  if (!focus) return;
  if (open) (document.querySelector("#ns-input") ?? document.querySelector("#assistant-close")).focus({ preventScroll: true });
  else toggle.focus();
}

if (drawer && toggle) {
  toggle.addEventListener("click", () => setOpen(drawer.dataset.open !== "true"));
  document.querySelector("#assistant-close").addEventListener("click", () => setOpen(false));
  drawer.addEventListener("keydown", (event) => {
    // Escape inside an open dialog (the start confirmation) closes that dialog, not the drawer.
    if (event.key === "Escape" && !document.querySelector("dialog[open]")) setOpen(false);
  });
  // A link to #assistant opens it.
  if (location.hash === "#assistant") setOpen(true, { focus: false });
}

// The suggested questions under the chat: each one sends its words, as if typed.
for (const button of document.querySelectorAll("#suggestions button")) {
  button.addEventListener("click", () => {
    const input = document.querySelector("#ns-input");
    const send = document.querySelector("#ns-send");
    if (!input || !send || send.disabled) return;
    input.value = button.textContent;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    send.click();
  });
}
