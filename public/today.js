// Only the browser knows which day it is where the person is.
{
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  document.currentScript.previousElementSibling.value = now.toISOString().slice(0, 10);
}
