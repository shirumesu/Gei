// The memo page: loads the store (data.js), then renders the view the hash names.
//   #/ or #/p/<project>                        概览
//   #/sessions/<project>/<words>               会话 list; #/s/<path> one session
//   #/entries/<project>/<order>/<words>        记忆 list; #/e/<id> one entry
//   #/quality/<project>                        检索
import { entries, entry } from "./entries.js";
import { load, state } from "./data.js";
import { overview } from "./overview.js";
import { h, time } from "./parts.js";
import { quality } from "./quality.js";
import { session, sessions } from "./sessions.js";

const view = document.getElementById("view");
const status = document.getElementById("status");

function render(nodes) { view.replaceChildren(...[nodes].flat(Infinity).filter(Boolean)); }

async function route() {
  const [, kind = "", ...args] = location.hash.split("/").map(part => decodeURIComponent(part));
  const [arg = "", second = "", third = ""] = args;
  for (const link of document.querySelectorAll(".bar nav a")) link.classList.toggle("on", link.dataset.view === (kind === "s" ? "sessions" : kind === "e" ? "entries" : kind === "p" ? "" : kind));
  try {
    if (kind === "s") render(await session(arg));
    else if (kind === "e") render(entry(arg));
    else if (kind === "sessions") render(sessions(arg, second));
    else if (kind === "entries") render(entries(arg, second, third));
    else if (kind === "quality") render(quality(arg));
    else render(overview(kind === "p" ? arg : ""));
    window.scrollTo(0, 0);
  } catch (error) { render(h("p", { class: "error" }, error.message)); }
}

window.addEventListener("hashchange", route);
load().then(() => {
  status.textContent = `记忆库 ${time(state.date)} · ${state.sessions.length} 个会话`;
  return route();
}).catch(error => { status.textContent = ""; render(h("p", { class: "error" }, `读不到记忆库：${error.message}`)); });
