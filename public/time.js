// Only the browser knows which day it was where the person is.
const time = document.querySelector("time");
time.textContent = new Date(time.dateTime).toLocaleDateString("en-GB", { dateStyle: "long" });
