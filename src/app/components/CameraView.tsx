import { familyLabel } from '../lib/triOrbPreferences';
import { RecordingControl } from './RecordingControl';
import { useEffect, useRef, useState } from 'react';
import {
  CameraSource,
  CameraStatus,
  DetectionResult,
  DetectionSettings,
  DetectionWorkerRequest,
  DetectionWorkerResponse,
  DetectorBackend,
  getRealtimeDetectorLabel,
  isRealtimeDetectionSupported,
  PERFORMANCE_PROFILES,
} from '../types/detection';

interface CameraViewProps {
  isDetecting: boolean;
  settings: DetectionSettings;
  onSourceChange: (source: CameraSource) => void;
  onDetectionUpdate: (results: DetectionResult[], backend: DetectorBackend) => void;
  onCameraStateChange: (status: CameraStatus, message?: string) => void;
}

const EMPTY_DETECTIONS: DetectionResult[] = [];

export function CameraView({
  isDetecting,
  settings,
  onDetectionUpdate,
  onSourceChange,
  onCameraStateChange,
}: CameraViewProps) {
  const performanceConfig = PERFORMANCE_PROFILES[settings.performanceProfile];
  const fullSpeed = settings.performanceProfile === 'full';
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraRequest = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const cancelFrameRef = useRef<(() => void) | null>(null);
  const completedFramesRef = useRef(0);
  const [detectionFps, setDetectionFps] = useState<number | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerBusyRef = useRef(false);
  const generationRef = useRef(0);
  const frameRef = useRef(0);
  const isDetectingRef = useRef(isDetecting);
  const settingsRef = useRef(settings);
  const detectionHistoryRef = useRef<Map<string, { count: number; detection: DetectionResult }>>(new Map());
  const lastProfileRef = useRef(settings.performanceProfile);
  const lastBackendRef = useRef<DetectorBackend>('unavailable');
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('requesting');
  const [error, setError] = useState<string | null>(null);
  const [pipelineLabel, setPipelineLabel] = useState('Tag detector standby');

  useEffect(() => {
    isDetectingRef.current = isDetecting;
  }, [isDetecting]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    captureCanvasRef.current = document.createElement('canvas');
    setupWorker();
    startCamera();

    return () => {
      stopDetection();
      stopCamera();
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (isDetecting && cameraStatus === 'ready') {
      startDetection();
      return;
    }

    stopDetection();
  }, [cameraStatus, isDetecting, settings]);

  useEffect(() => {
    if (lastProfileRef.current === settings.performanceProfile) {
      return;
    }

    lastProfileRef.current = settings.performanceProfile;
    startCamera();
  }, [settings.performanceProfile]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopDetection();
        return;
      }

      if (isDetectingRef.current && cameraStatus === 'ready') {
        startDetection();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [cameraStatus, settings]);

  useEffect(() => {
    if (!fullSpeed || !isDetecting || cameraStatus !== 'ready') return;
    let lastSample = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      setDetectionFps(completedFramesRef.current * 1000 / (now - lastSample));
      completedFramesRef.current = 0;
      lastSample = now;
    }, 1000);
    return () => window.clearInterval(timer);
  }, [fullSpeed, isDetecting, cameraStatus, settings]);

  useEffect(() => {
    const video = videoRef.current;
    const track = streamRef.current?.getVideoTracks()[0];
    if (cameraStatus !== 'ready' || !video || !track) return;
    const reportSource = () => {
      const { videoWidth: width, videoHeight: height } = video;
      if (!width || !height || track.readyState !== 'live') return;
      const camera = track.getSettings();
      const key = JSON.stringify([camera.deviceId || track.label, settings.performanceProfile, width, height]);
      onSourceChange({ key, width, height });
    };
    reportSource();
    video.addEventListener('resize', reportSource);
    return () => video.removeEventListener('resize', reportSource);
  }, [cameraStatus, settings.performanceProfile, onSourceChange]);

  const updateCameraState = (status: CameraStatus, message?: string) => {
    setCameraStatus(status);
    setError(status === 'ready' ? null : message ?? null);
    onCameraStateChange(status, message);
  };

  const clearDetectionHistory = () => {
    detectionHistoryRef.current = new Map();
  };

  const filterStableDetections = (detections: DetectionResult[]) => {
    const nextHistory = new Map<string, { count: number; detection: DetectionResult }>();
    const confirmedDetections: DetectionResult[] = [];

    detections.forEach(detection => {
      const detectionKey = `${detection.family ?? 'unknown'}:${detection.id}`;
      const previous = detectionHistoryRef.current.get(detectionKey);
      const count = previous ? previous.count + 1 : 1;

      nextHistory.set(detectionKey, {
        count,
        detection,
      });

      if (count >= 2) {
        confirmedDetections.push(detection);
      }
    });

    detectionHistoryRef.current = nextHistory;
    return confirmedDetections;
  };

  const setupWorker = () => {
    if (typeof Worker === 'undefined') {
      lastBackendRef.current = 'unavailable';
      setPipelineLabel('Worker unavailable');
      return;
    }

    try {
      const worker = new Worker(new URL('../workers/detectorWorker.js', import.meta.url));

      worker.onmessage = (event: MessageEvent<DetectionWorkerResponse>) => {
        if (event.data.generation !== generationRef.current) {
          return;
        }
        workerBusyRef.current = false;
        lastBackendRef.current = event.data.backend;
        setPipelineLabel(
          event.data.backend === 'wasm'
            ? `${getRealtimeDetectorLabel(settingsRef.current)} active`
            : event.data.error ?? 'Detector unavailable',
        );

        if (!isDetectingRef.current) {
          return;
        }

        if (event.data.backend === 'wasm') completedFramesRef.current += 1;

        const stableDetections = filterStableDetections(event.data.detections);
        drawDetections(stableDetections);
        onDetectionUpdate(stableDetections, event.data.backend);
      };

      worker.onerror = workerError => {
        console.warn('Detector worker failed.', workerError);
        workerBusyRef.current = false;
        lastBackendRef.current = 'unavailable';
        clearDetectionHistory();
        clearCanvas();
        onDetectionUpdate(EMPTY_DETECTIONS, 'unavailable');
        setPipelineLabel('Detector unavailable');
        workerRef.current?.terminate();
        workerRef.current = null;
      };

      workerRef.current = worker;
      setPipelineLabel('Tag detector loading');
    } catch (workerError) {
      console.warn('Detector worker could not be initialized.', workerError);
      lastBackendRef.current = 'unavailable';
      clearDetectionHistory();
      setPipelineLabel('Detector unavailable');
      workerRef.current = null;
    }
  };

  const ensureVideoMetadata = async (video: HTMLVideoElement) => {
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      return;
    }

    await new Promise<void>(resolve => {
      const handleLoadedMetadata = () => {
        video.removeEventListener('loadedmetadata', handleLoadedMetadata);
        resolve();
      };

      video.addEventListener('loadedmetadata', handleLoadedMetadata);
    });
  };

  const startCamera = async () => {
    stopDetection();
    stopCamera();
    clearDetectionHistory();
    const request = cameraRequest.current;
    updateCameraState('requesting');

    if (!window.isSecureContext) {
      updateCameraState('unsupported', 'カメラは HTTPS または localhost でのみ利用できます。');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      updateCameraState('unsupported', 'このブラウザではカメラ API が利用できません。');
      return;
    }

    try {
      const constraints = {
        facingMode: { ideal: 'environment' },
        width: { ideal: performanceConfig.width },
        height: { ideal: performanceConfig.height },
        ...(fullSpeed ? { frameRate: { ideal: 240 }, resizeMode: { ideal: 'none' } } : {}),
      };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: constraints });

      if (request !== cameraRequest.current || !videoRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const video = videoRef.current;
      video.srcObject = stream;
      streamRef.current = stream;
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        if (request !== cameraRequest.current) return;
        stopCamera();
        updateCameraState('error', 'カメラの接続が切れました。');
      }, { once: true });
      await video.play();
      if (request !== cameraRequest.current) return;
      await ensureVideoMetadata(video);
      if (request !== cameraRequest.current) return;
      resizeCanvas();
      updateCameraState('ready');
    } catch (err) {
      if (request !== cameraRequest.current) return;
      stopCamera();
      console.error('Camera access error:', err);
      const message =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'カメラへのアクセスが拒否されました。ブラウザ設定で許可してください。'
          : 'カメラを起動できませんでした。ページを再読み込みして再試行してください。';
      updateCameraState('error', message);
    }
  };

  const stopCamera = () => {
    cameraRequest.current += 1;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const extractGrayscaleFrame = (video: HTMLVideoElement) => {
    if (!captureCanvasRef.current) {
      return null;
    }

    const captureCanvas = captureCanvasRef.current;
    const width = video.videoWidth;
    const height = video.videoHeight;

    if (captureCanvas.width !== width || captureCanvas.height !== height) {
      captureCanvas.width = width;
      captureCanvas.height = height;
    }

    const ctx = captureCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return null;
    }

    ctx.drawImage(video, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height).data;
    const grayscale = new Uint8Array(width * height);

    for (let pixelIndex = 0, dataIndex = 0; pixelIndex < grayscale.length; pixelIndex += 1, dataIndex += 4) {
      const red = imageData[dataIndex];
      const green = imageData[dataIndex + 1];
      const blue = imageData[dataIndex + 2];
      grayscale[pixelIndex] = (red * 77 + green * 150 + blue * 29) >> 8;
    }

    return grayscale;
  };

  const startDetection = () => {
    stopDetection();
    frameRef.current = 0;
    let lastMediaTime = -1;

    const scheduleFrame = (video: HTMLVideoElement) => {
      if (fullSpeed && typeof video.requestVideoFrameCallback === 'function') {
        const id = video.requestVideoFrameCallback(detectFrame);
        cancelFrameRef.current = () => video.cancelVideoFrameCallback(id);
      } else {
        const id = requestAnimationFrame(detectFrame);
        cancelFrameRef.current = () => cancelAnimationFrame(id);
      }
    };

    const detectFrame = () => {
      if (!videoRef.current || !isDetectingRef.current || document.hidden) {
        return;
      }

      const video = videoRef.current;
      scheduleFrame(video);
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) {
        return;
      }

      if (fullSpeed && typeof video.requestVideoFrameCallback !== 'function') {
        if (video.currentTime === lastMediaTime) return;
        lastMediaTime = video.currentTime;
      }

      resizeCanvas();
      frameRef.current += 1;

      if (!workerBusyRef.current && frameRef.current % performanceConfig.frameSkip === 0) {
        if (!isRealtimeDetectionSupported(settings)) {
          lastBackendRef.current = 'unavailable';
          clearDetectionHistory();
          setPipelineLabel('No detector families selected');
          clearCanvas();
          onDetectionUpdate(EMPTY_DETECTIONS, 'unavailable');
          return;
        }

        const grayscale = extractGrayscaleFrame(video);

        if (!grayscale) {
          lastBackendRef.current = 'unavailable';
          clearDetectionHistory();
          setPipelineLabel('Frame capture unavailable');
          clearCanvas();
          onDetectionUpdate(EMPTY_DETECTIONS, 'unavailable');
        } else {
          workerBusyRef.current = true;
          const request: DetectionWorkerRequest = {
            type: 'detect',
            width: video.videoWidth,
            height: video.videoHeight,
            frame: frameRef.current,
            generation: generationRef.current,
            settings,
            grayscale: grayscale.buffer,
          };

          if (workerRef.current) {
            workerRef.current.postMessage(request, [request.grayscale]);
          } else {
            lastBackendRef.current = 'unavailable';
            clearDetectionHistory();
            setPipelineLabel('Detector unavailable');
            clearCanvas();
            onDetectionUpdate(EMPTY_DETECTIONS, 'unavailable');
            workerBusyRef.current = false;
          }
        }
      }
    };

    if (videoRef.current) scheduleFrame(videoRef.current);
  };

  const stopDetection = () => {
    generationRef.current += 1;
    workerRef.current?.postMessage({ type: 'reset' });
    cancelFrameRef.current?.();
    cancelFrameRef.current = null;
    completedFramesRef.current = 0;
    setDetectionFps(null);

    workerBusyRef.current = false;
    clearDetectionHistory();
    clearCanvas();
    onDetectionUpdate(EMPTY_DETECTIONS, lastBackendRef.current);
  };

  const resizeCanvas = () => {
    if (!videoRef.current || !canvasRef.current) {
      return;
    }

    const canvas = canvasRef.current;
    const width = videoRef.current.videoWidth;
    const height = videoRef.current.videoHeight;

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
  };

  const clearCanvas = () => {
    if (!canvasRef.current) {
      return;
    }

    const ctx = canvasRef.current.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
  };

  const drawDetections = (detections: DetectionResult[]) => {
    if (!canvasRef.current) {
      return;
    }

    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) {
      return;
    }

    clearCanvas();

    detections.forEach(detection => {
      const isArUco = detection.tagType === 'ArUco';
      const isTriOrb = detection.tagType === 'TriOrb';
      const color = isTriOrb ? '#fbbf24' : isArUco ? '#38bdf8' : '#22c55e';
      ctx.strokeStyle = color;
      const scale = isTriOrb ? Math.max(1, Math.min(ctx.canvas.width, ctx.canvas.height) / 540) : 1;
      ctx.lineWidth = 3 * scale;
      ctx.beginPath();
      detection.corners.forEach((corner, index) => {
        if (index === 0) {
          ctx.moveTo(corner[0], corner[1]);
        } else {
          ctx.lineTo(corner[0], corner[1]);
        }
      });
      ctx.closePath();
      ctx.stroke();

      ctx.fillStyle = color;
      detection.corners.forEach(corner => {
        ctx.beginPath();
        ctx.arc(corner[0], corner[1], 4 * scale, 0, 2 * Math.PI);
        ctx.fill();
      });

      if (isTriOrb) {
        // object-cover crops both the canvas and video. Keep the label in the visible area.
        const { width: w, height: h, clientWidth, clientHeight } = ctx.canvas;
        const fit = Math.max(clientWidth / w, clientHeight / h) || 1;
        const cropX = (w - clientWidth / fit) / 2;
        const cropY = (h - clientHeight / fit) / 2;
        const left = Math.min(...detection.corners.map(([x]) => x));
        const top = Math.min(...detection.corners.map(([, y]) => y));
        const distance = detection.position?.distanceMm;
        const grid = familyLabel(detection.family)?.split('_').at(-1);
        const label = `${grid} · ID ${detection.id}` + (distance ? ` · ≈${Math.round(distance)} mm` : '');
        ctx.save();
        ctx.font = `bold ${12 * scale}px sans-serif`;
        const width = ctx.measureText(label).width + 14 * scale;
        const x = Math.max(cropX, Math.min(left, w - cropX - width));
        const y = Math.max(cropY, Math.min(top - 27 * scale, h - cropY - 24 * scale));
        ctx.fillStyle = 'rgba(8, 10, 14, 0.87)';
        ctx.fillRect(x, y, width, 24 * scale);
        ctx.fillStyle = color;
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + 7 * scale, y + 12 * scale);
        ctx.restore();
        return;
      }

      const anchorX = detection.corners[0][0];
      const anchorY = detection.corners[0][1] - 52;

      ctx.fillStyle = 'rgba(3, 7, 18, 0.82)';
      ctx.fillRect(anchorX - 4, anchorY, 156, 48);

      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(`ID ${detection.id}`, anchorX + 8, anchorY + 8);

      ctx.fillStyle = isArUco ? '#bae6fd' : '#bbf7d0';
      ctx.font = '12px sans-serif';
      ctx.fillText(
        detection.family ?? 'Unknown family',
        anchorX + 8,
        anchorY + 26,
      );
    });
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <video
        ref={videoRef}
        className="absolute inset-0 h-full w-full object-cover"
        autoPlay
        playsInline
        muted
      />
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      />
      <div className="pointer-events-none absolute bottom-36 left-4 z-10 hidden rounded-full border border-emerald-400/40 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-200 backdrop-blur sm:block">
        {pipelineLabel}
      </div>
      {fullSpeed && isDetecting && cameraStatus === 'ready' && (
        <div className="pointer-events-none absolute bottom-[calc(env(safe-area-inset-bottom)+7rem)] left-4 z-10 rounded-xl border border-white/15 bg-neutral-950/85 px-3 py-2 text-xs text-white">
          <div className="font-semibold tabular-nums">検出 {detectionFps?.toFixed(1) ?? '—'} FPS</div>
          <div className="text-white/70">{videoRef.current?.videoWidth} × {videoRef.current?.videoHeight}</div>
        </div>
      )}
      <RecordingControl stream={cameraStatus === 'ready' ? streamRef.current : null} />
      {cameraStatus === 'requesting' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="rounded-2xl border border-white/10 bg-black/60 px-5 py-4 text-sm text-white">
            カメラを初期化しています...
          </div>
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm">
          <div className="max-w-sm rounded-2xl border border-red-400/30 bg-red-950/60 p-6 text-center text-white shadow-2xl">
            <p className="text-base font-semibold">カメラを利用できません</p>
            <p className="mt-3 text-sm leading-6 text-red-100">{error}</p>
            <button
              onClick={startCamera}
              className="mt-5 rounded-full bg-white px-5 py-2 text-sm font-semibold text-red-950 transition hover:bg-red-100"
            >
              再試行
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
