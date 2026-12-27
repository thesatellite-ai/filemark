/** Files a document shows inside itself. */
const PICTURE = /\.(?:png|jpe?g|gif|svg|webp|avif|bmp|ico|mp4|webm|mov)$/i;

export const isPicture = (path: string): boolean => PICTURE.test(path);
