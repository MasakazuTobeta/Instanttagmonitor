import { useEffect, useRef, useState } from 'react';
import { Download, Square, X } from 'lucide-react';

interface Clip {
  url: string;
  filename: string;
}

function elapsedTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return [minutes, seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
}

export function RecordingControl({ stream }: { stream: MediaStream | null }) {
  const recorderRef = useRef<MediaRecorder | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [clip, setClip] = useState<Clip | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (startedAt === null) return;
    const timer = window.setInterval(() => {
      setSeconds(Math.floor((performance.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  useEffect(() => {
    if (clip) return () => URL.revokeObjectURL(clip.url);
  }, [clip]);

  useEffect(() => {
    return () => {
      const recorder = recorderRef.current;
      if (!recorder) return;
      recorder.onstop = null;
      recorder.onerror = null;
      recorder.ondataavailable = null;
      if (recorder.state !== 'inactive') recorder.stop();
    };
  }, []);

  useEffect(() => {
    if (!stream) return;
    return stop;
  }, [stream]);

  function start() {
    if (!stream || recorderRef.current) return;
    setError('');
    try {
      // The camera stream is video-only. The overlay lives on a separate canvas.
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => setError('録画が中断されました');
      recorder.onstop = () => {
        recorderRef.current = null;
        setStartedAt(null);
        if (!chunks.length) {
          setError('録画データを取得できませんでした');
          return;
        }
        const type = chunks[0].type || recorder.mimeType;
        const extension = type.split(';')[0].split('/')[1] || 'webm';
        const url = URL.createObjectURL(new Blob(chunks, { type }));
        setClip({ url, filename: `camera-${timestamp}.${extension}` });
      };
      recorder.start(1000);
      recorderRef.current = recorder;
      setSeconds(0);
      setStartedAt(performance.now());
    } catch {
      setError('録画を開始できませんでした');
    }
  }

  function stop() {
    const recorder = recorderRef.current;
    if (recorder?.state === 'recording') recorder.stop();
  }

  const supported = typeof MediaRecorder !== 'undefined';
  const button = 'flex h-12 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold';
  return (
    <div className="absolute bottom-[calc(env(safe-area-inset-bottom)+7rem)] right-4 z-10 flex flex-col items-end gap-2 text-white">
      {error && <p role="alert" className="rounded-xl bg-black/80 px-3 py-2 text-xs">{error}</p>}
      <div className="flex items-center rounded-full border border-white/20 bg-neutral-950/75 shadow-lg backdrop-blur-xl">
        {clip ? (
          <>
            <a href={clip.url} download={clip.filename} className={button}>
              <Download className="size-4" />動画を保存
            </a>
            <button
              aria-label="録画を破棄"
              className="flex size-12 items-center justify-center border-l border-white/20"
              onClick={() => {
                if (window.confirm('この録画を閉じますか？ 保存していない動画は失われます。')) {
                  setClip(null);
                  setError('');
                }
              }}
            >
              <X className="size-4" />
            </button>
          </>
        ) : startedAt !== null ? (
          <button onClick={stop} className={button + ' bg-red-600 tabular-nums'}>
            <Square className="size-4 fill-current" />録画停止 {elapsedTime(seconds)}
          </button>
        ) : (
          <button onClick={start} disabled={!stream || !supported} className={button + ' disabled:opacity-60'}>
            <span className="size-3 rounded-full bg-red-500 ring-2 ring-white/90 ring-offset-2 ring-offset-neutral-950" />
            {supported ? '元映像を録画' : '録画非対応'}
          </button>
        )}
      </div>
    </div>
  );
}
