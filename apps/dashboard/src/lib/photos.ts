const LIGHT_BYTES = 1_000_000;
const LONGEST_SIDE = 1600;
const JPEG = "image/jpeg";
const EXTENSION = /\.\w+$/u;

const redrawn = async (
  file: File,
  photo: ImageBitmap,
  longestSide: number,
  quality: number,
) => {
  const scale = Math.min(1, longestSide / Math.max(photo.width, photo.height));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(photo.width * scale)),
    Math.max(1, Math.round(photo.height * scale)),
  );
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("This browser cannot draw a photo");
  }
  context.imageSmoothingQuality = "high";
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type: JPEG, quality });
  return new File([blob], `${file.name.replace(EXTENSION, "")}.jpg`, {
    type: JPEG,
  });
};

export async function lightened(file: File) {
  try {
    const photo = await createImageBitmap(file);
    const light =
      Math.max(photo.width, photo.height) <= LONGEST_SIDE &&
      file.size <= LIGHT_BYTES;
    const ready = light ? file : await redrawn(file, photo, LONGEST_SIDE, 0.9);
    photo.close();
    return ready;
  } catch {
    return file;
  }
}

export async function shrunk(file: File, longestSide: number, bytes: number) {
  const photo = await createImageBitmap(file);
  const sharp = await redrawn(file, photo, longestSide, 0.85);
  const small =
    sharp.size > bytes ? await redrawn(file, photo, longestSide, 0.6) : sharp;
  photo.close();
  if (small.size > bytes) {
    throw new Error(`${file.name} stays over ${bytes} bytes`);
  }
  return small;
}
