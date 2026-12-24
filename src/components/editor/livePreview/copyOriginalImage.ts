async function originalPng(image: HTMLImageElement): Promise<Blob> {
  // 本地 PNG 直接交给剪贴板，其他格式按原始像素尺寸转为 PNG。
  const src = image.currentSrc || image.src;
  // Tauri 允许显示 data: 图片，但内容安全策略不允许 fetch 这类 URL。
  const pngPrefix = "data:image/png;base64,";
  if (src.startsWith(pngPrefix)) {
    const binary = atob(src.slice(pngPrefix.length));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: "image/png" });
  }
  if (src.startsWith("blob:")) {
    const blob = await fetch(src).then((response) => response.blob());
    if (blob.type === "image/png") return blob;
  }
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context || !canvas.width || !canvas.height)
    throw new Error("Invalid image");
  context.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Invalid PNG"))),
      "image/png",
    );
  });
}

export async function copyOriginalImage(
  image: HTMLImageElement,
): Promise<void> {
  // WebKit 需要在用户手势内立即写入，图片解码通过 Promise 交给剪贴板。
  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": originalPng(image) }),
  ]);
}
