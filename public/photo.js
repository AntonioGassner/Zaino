// Camera files take several megabytes and record where they were taken. The inventory lists every photo, so send a
// small JPEG image with nothing but the picture.
const longestSide = 1280; // pixels
const input = document.querySelector("input[type=file]");
const button = input.form.querySelector("button");
const problem = document.createElement("p");
problem.role = "alert";
input.form.insertBefore(problem, button);

input.addEventListener("change", async () => {
  problem.textContent = "";
  const [file] = input.files;
  if (!file) return;
  input.disabled = button.disabled = true;
  try {
    const chosen = new DataTransfer();
    chosen.items.add(new File([await shrink(file)], "photo.jpg", { type: "image/jpeg" }));
    input.files = chosen.files;
  } catch {
    input.value = "";
    problem.textContent = "This file is not a picture your browser can open. Choose another one.";
  } finally {
    input.disabled = button.disabled = false;
  }
});
input.disabled = false;

async function shrink(file) {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, longestSide / Math.max(picture.width, picture.height));
  const canvas = new OffscreenCanvas(Math.ceil(picture.width * scale), Math.ceil(picture.height * scale));
  const context = canvas.getContext("2d");
  // JPEG has no transparency and would turn it black.
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 });
}
