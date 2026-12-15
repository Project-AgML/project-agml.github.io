import { useRef, useState } from 'react';
import type { ImageSearchStatus } from '../lib/imageSearch';
import styles from './ImageSearchPanel.module.css';

export function ImageSearchPanel({
  status,
  modelReady,
  error,
  previewUrl,
  fileName,
  matchCount,
  indexedCount,
  onSelectFile,
  onClear,
  onClose,
}: {
  status: ImageSearchStatus;
  modelReady: boolean;
  error: string | null;
  previewUrl: string | null;
  fileName: string | null;
  matchCount: number | null;
  indexedCount: number | null;
  onSelectFile: (file: File) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (file && file.type.startsWith('image/')) {
      onSelectFile(file);
    }
  };

  return (
    <div
      className={`${styles.panel} ${dragging ? styles.panelDragging : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        handleFiles(e.dataTransfer.files);
      }}
      onPaste={(e) => {
        const item = Array.from(e.clipboardData.items).find((it) => it.type.startsWith('image/'));
        const file = item?.getAsFile();
        if (file) onSelectFile(file);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className={styles.hiddenInput}
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {previewUrl ? (
        <div className={styles.activeRow}>
          <img src={previewUrl} alt="Query preview" className={styles.previewThumb} />
          <div className={styles.activeInfo}>
            <div className={styles.activeTop}>
              <span className={styles.fileName}>{fileName}</span>
              {status === 'loading-model' && (
                <span className={styles.statusPill}>Loading DINOv2-small (~22 MB, cached after first use)…</span>
              )}
              {status === 'embedding' && <span className={styles.statusPill}>Embedding image…</span>}
              {status === 'ready' && matchCount != null && (
                <span className={styles.readyPill}>
                  Ranked {matchCount.toLocaleString()} dataset{matchCount === 1 ? '' : 's'} by visual similarity
                  {indexedCount != null ? ` (DINOv2-small · ${indexedCount} indexed)` : ''}
                </span>
              )}
              {status === 'error' && error && <span className={styles.errorPill}>{error}</span>}
            </div>
            <p className={styles.hint}>
              Drag & drop another image here, or combine with the sidebar filters to narrow results.
            </p>
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.actionButton}
              onClick={() => inputRef.current?.click()}
            >
              Change image
            </button>
            <button type="button" className={styles.actionButton} onClick={onClear}>
              Clear
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.dropRow}>
          <div className={styles.dropText}>
            <div className={styles.activeTop}>
              <strong>Visual similarity search</strong>
              {status === 'loading-model' && (
                <span className={styles.statusPill}>Loading DINOv2-small (~22 MB, cached after first use)…</span>
              )}
              {modelReady && status !== 'error' && (
                <span className={styles.readyPill}>
                  Model ready{indexedCount != null ? ` · ${indexedCount} datasets indexed` : ''}
                </span>
              )}
              {status === 'error' && error && <span className={styles.errorPill}>{error}</span>}
            </div>
            <span className={styles.hint}>
              Drop an agricultural photo here, paste from clipboard, or choose a file to find visually similar datasets (runs locally in your browser with DINOv2-small).
            </span>
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primaryActionButton}
              onClick={() => inputRef.current?.click()}
            >
              Choose image
            </button>
            <button type="button" className={styles.actionButton} onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
