// The landing page's forms: the same as the windows other sites open, used here directly.
import { StartForm, JoinForm } from "./forms.js";
import { el } from "./mattering.js";

const box = document.querySelector("#form-box");
const tabStart = document.querySelector("#tab-start");
const tabJoin = document.querySelector("#tab-join");
const joinInvite = document.querySelector("#join-invite");
const invite = document.querySelector("#invite");

function select(join) {
  tabStart.setAttribute("aria-selected", String(!join));
  tabJoin.setAttribute("aria-selected", String(join));
  joinInvite.hidden = !join;
  if (join) {
    box.replaceChildren(el("p", "Paste your invitation, then read its terms.", "sub"));
    invite.focus();
  } else {
    void StartForm.show(box, {});
  }
}
tabStart.addEventListener("click", () => select(false));
tabJoin.addEventListener("click", () => select(true));
document.querySelector("#read-invite").addEventListener("click", () => {
  const code = invite.value.trim();
  if (!/^inv_[A-Za-z0-9_-]{8,80}$/.test(code)) {
    box.replaceChildren(el("p", "An invitation starts inv_.", "error"));
    return;
  }
  void JoinForm.show(box, code);
});
// A link may carry the invitation: #join=inv_…
const fromLink = /^#join=(inv_[A-Za-z0-9_-]{8,80})$/.exec(location.hash)?.[1];
if (fromLink) {
  invite.value = fromLink;
  select(true);
  void JoinForm.show(box, fromLink);
} else select(false);
