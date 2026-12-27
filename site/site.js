// Copy buttons, on every page.
(() => {
  const status = document.querySelector("#copy-status");
  for (const button of document.querySelectorAll("[data-copy]")) {
    button.addEventListener("click", async () => {
      let message = "Copied";
      try {
        await navigator.clipboard.writeText(document.getElementById(button.dataset.copy).textContent.trim());
        button.classList.add("done");
        setTimeout(() => button.classList.remove("done"), 1500);
      } catch {
        message = "Copy is blocked by this browser. Select the text instead.";
      }
      if (status) { status.textContent = ""; status.textContent = message; }
    });
  }
})();
