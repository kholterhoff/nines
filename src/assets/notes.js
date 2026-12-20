// The note on a label with an asterisk shows while it is pointed at, tapped or reached with the keyboard (style.css).
// Escape puts it away until the next one.
document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.body.classList.add("notes-off"); });
for (const type of ["pointerover", "focusin"]) document.addEventListener(type, (e) => { if (e.target.closest?.(".has-note")) document.body.classList.remove("notes-off"); });
// With a mouse the note has already been seen, so a click does what it does on the rest of the card: open the archive's page.
document.addEventListener("click", (e) => {
  const link = e.pointerType === "mouse" && e.target.closest(".archive-card .has-note") && e.target.closest(".archive-card").querySelector("h2 a");
  if (link) link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey }));
});
