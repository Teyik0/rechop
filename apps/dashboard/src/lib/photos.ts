const LIGHT_BYTES = 1_000_000;
const LONGEST_SIDE = 1600;

export async function lightened(file: File) {
  try {
    const photo = await createImageBitmap(file);
    const scale = Math.min(
      1,
      LONGEST_SIDE / Math.max(photo.width, photo.height),
    );
    if (scale === 1 && file.size <= LIGHT_BYTES) {
      photo.close();
      return file;
    }
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(photo.width * scale)),
      Math.max(1, Math.round(photo.height * scale)),
    );
    const context = canvas.getContext("2d");
    if (!context) {
      return file;
    }
    context.imageSmoothingQuality = "high";
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(photo, 0, 0, canvas.width, canvas.height);
    photo.close();
    const type = "image/jpeg";
    const blob = await canvas.convertToBlob({ type, quality: 0.9 });
    return new File([blob], file.name, { type });
  } catch {
    return file;
  }
}
