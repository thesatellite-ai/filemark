import { useEffect, useState } from "react";
import { PICTURE_SRC_ATTR, PICTURE_STATE_ATTR, type AssetResolver } from "@filemark/core";

const ABSOLUTE = /^(https?:|data:|blob:|chrome-extension:)/;

export function SmartImage({
  src,
  alt,
  assets,
  ...rest
}: React.ImgHTMLAttributes<HTMLImageElement> & {
  assets?: AssetResolver;
}) {
  const [resolved, setResolved] = useState<string | undefined>(
    typeof src === "string" ? src : undefined
  );

  const [looking, setLooking] = useState(() => Boolean(assets) && typeof src === "string" && !!src && !ABSOLUTE.test(src));

  useEffect(() => {
    if (!src || typeof src !== "string") return;
    if (!assets) return;
    if (ABSOLUTE.test(src)) {
      setResolved(src);
      setLooking(false);
      return;
    }
    let cancelled = false;
    setLooking(true);
    assets
      .resolve(src)
      .then((r) => !cancelled && r && setResolved(r))
      .catch(() => {})
      .finally(() => !cancelled && setLooking(false));
    return () => {
      cancelled = true;
    };
  }, [src, assets]);

  // For saving the document's images: whether the address is known yet, and the
  // name the picture has in the document, which a blob: address no longer says.
  const marks = {
    [PICTURE_STATE_ATTR]: looking ? "loading" : undefined,
    [PICTURE_SRC_ATTR]: typeof src === "string" && !src.startsWith("data:") ? src : undefined,
  };
  return <img {...rest} {...marks} src={resolved} alt={alt ?? ""} loading="lazy" />;
}
