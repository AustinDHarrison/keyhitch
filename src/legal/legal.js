// Shows what changed when an update opens this page (legal.html?updated=<old version>),
// and records acceptance of the current notice.
import { NOTICE_VERSION, acceptedVersion, acceptNotice, changesSince } from "../lib/notice.js";

const seen = await acceptedVersion();
if (seen > 0 && seen < NOTICE_VERSION) {
  const list = document.getElementById("changedList");
  const items = changesSince(seen);
  for (const text of items.length ? items : ["See the sections below for the details."]) {
    const li = document.createElement("li");
    li.textContent = text;
    list.append(li);
  }
  const box = document.getElementById("changed");
  box.hidden = false;
  document.getElementById("acceptChanged").addEventListener("click", async () => {
    await acceptNotice();
    box.hidden = true;
  });
}
