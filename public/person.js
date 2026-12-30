// Phones are shared. When someone signs in or out in one tab, the others stop showing the last person's pages.
const { person } = document.currentScript.dataset;
const tabs = new BroadcastChannel("person");
tabs.onmessage = ({ data }) => {
  if (data !== person) location.replace("/");
};
tabs.postMessage(person);
// A page that the browser kept for the back button may show what the person can no longer see.
addEventListener("pageshow", ({ persisted }) => {
  if (persisted) location.reload();
});
