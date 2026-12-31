// Only the browser knows which day it was where the person is.
// A page can run this once for each of its dates, so the name has to stay inside the block.
{
  const time = document.currentScript.previousElementSibling;
  time.textContent = new Date(time.dateTime).toLocaleDateString("en-GB", { dateStyle: "long" });
}
