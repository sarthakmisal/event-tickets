import { useId, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { Button } from '../../components/ui';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/hooks';

/** Shrinks a photo to at most `max` px on its long side and re-encodes it (WebP, else JPEG). */
async function shrink(file: File, max: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const encode = (type: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.86));
  const webp = await encode('image/webp');
  if (webp && webp.type === 'image/webp') return webp;
  const jpeg = await encode('image/jpeg');
  if (!jpeg) throw new Error('Could not read this image');
  return jpeg;
}

/** Picks, resizes and uploads one image; reports its media id (or null when removed). */
export function ImageUpload({
  label,
  hint,
  url,
  wide = false,
  onChange,
}: {
  label: string;
  hint: string;
  url: string | null;
  wide?: boolean;
  onChange: (media: { id: string; url: string } | null) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function pick(file: File | undefined) {
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      const blob = await shrink(file, wide ? 2000 : 1400);
      onChange(await api.media.upload(blob));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="field">
      <label htmlFor={id}>
        {label} <span className="opt">(optional)</span>
      </label>
      <div className="upl">
        <div className={`upl-preview${wide ? ' is-wide' : ''}`}>
          {url ? <img src={url} alt="" /> : <Icon name="image" />}
        </div>
        <div className="upl-actions">
          <input
            id={id}
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => void pick(e.target.files?.[0])}
          />
          <Button size="sm" busy={busy} onClick={() => input.current?.click()}>
            {url ? 'Replace' : 'Upload'}
          </Button>
          {url && (
            <button type="button" className="link" onClick={() => onChange(null)}>
              Remove
            </button>
          )}
          <span className="note">{hint}</span>
        </div>
      </div>
      {error && (
        <span className="err" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
