import { useEffect, useState } from "react";

export function PhotoPreview({ image, index }: { image: Blob; index: number }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const src = URL.createObjectURL(image);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [image]);
  return <img src={url} alt={`Binder photo ${index + 1}`} />;
}
