import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  Gauge,
  Plus,
  Sliders,
  Sparkles,
  Upload,
  Waves,
  X,
} from 'lucide-react';
import type {
  CutRange,
  MasteringSettings,
  MobileTab,
  Mp3Bitrate,
  PresetKey,
  ReviewLoop,
  Track,
  UndoSnapshot,
} from './types/studio';
import {
  TRACK_COLOR_ORDER,
  TRACK_PALETTES,
  audioBufferToWavBlob,
  clamp,
  cleanTrackName,
  createId,
  decodeAudioFileSafely,
  formatDb,
  getAudioContextConstructor,
  getTimelineDuration,
} from './utils/audioUtils';
import {
  chopAndJoinTracks,
  computeAutoLevelTracks,
  deleteClipAndJoin,
  joinAllClipsOnTrack,
  removeSilencesFromTrack,
  splitTrackAtTime,
} from './utils/audioEditing';
import {
  DEFAULT_MASTERING,
  PODCAST_PRESETS,
  applyMasteringSettings,
  buildMasteringGraph,
  exportProjectToMp3,
  mixTracksToAudioBuffer,
  type MasteringGraphNodes,
} from './utils/audioDsp';
import { RotaryKnob } from './components/RotaryKnob';
import { MixerFader } from './components/MixerFader';
import { SignalMeter } from './components/SignalMeter';
import { Timeline } from './components/Timeline';
import { TransportDeck } from './components/TransportDeck';
import { ExportRack } from './components/ExportRack';

const MAX_UNDO = 25;
const ACCEPTED_AUDIO_EXTENSIONS = /\.(mp3|wav|m4a|mp4|aac|ogg|opus|flac|webm|aiff?)$/i;

function computePeakFromAnalyser(analyser: AnalyserNode, buf: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(buf);
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i]);
    if (v > peak) peak = v;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / buf.length);
  const blended = Math.max(peak * 0.72, rms * 1.65);
  // Map linear amplitude to perceptual [0..1] across -42 dB .. 0 dB
  if (blended <= 0.0005) return 0;
  const db = 20 * Math.log10(blended);
  return clamp((db + 42) / 42, 0, 1);
}

export default function App() {
  // Core studio state
  const [projectName, setProjectName] = useState('Untitled Podcast Mix');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);

  // History (up to 25 steps)
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<UndoSnapshot[]>([]);

  // Transport & Editing markers
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [cutRange, setCutRange] = useState<CutRange | null>(null);
  const [reviewLoop, setReviewLoop] = useState<ReviewLoop | null>(null);
  const [preferredLoopDur, setPreferredLoopDur] = useState<2 | 5 | 10>(5);

  // Console Mixer & Mastering DSP
  const [masterDb, setMasterDb] = useState(0);
  const [masterMuted, setMasterMuted] = useState(false);
  const [mastering, setMastering] = useState<MasteringSettings>(DEFAULT_MASTERING);
  const [activePreset, setActivePreset] = useState<PresetKey>('podcast_pro');

  // Export
  const [bitrate, setBitrate] = useState<Mp3Bitrate>(192);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStage, setExportStage] = useState('');

  // Live dual-channel signal meter state (guarded inside rAF)
  const [signalL, setSignalL] = useState(0);
  const [signalR, setSignalR] = useState(0);

  // UI & Navigation
  const [mobileTab, setMobileTab] = useState<MobileTab>('timeline');
  const [isDecoding, setIsDecoding] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [toast, setToast] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);

  const durationSec = useMemo(() => getTimelineDuration(tracks), [tracks]);
  const selectedTrack = useMemo(
    () => tracks.find((t) => t.id === selectedTrackId) ?? tracks[0] ?? null,
    [tracks, selectedTrackId],
  );

  // Audio playback refs (single <audio> element routed through live Web Audio mastering graph)
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaSrcRef = useRef<MediaElementAudioSourceNode | null>(null);
  const graphRef = useRef<MasteringGraphNodes | null>(null);
  const analyserLRef = useRef<AnalyserNode | null>(null);
  const analyserRRef = useRef<AnalyserNode | null>(null);
  const timeBufLRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const timeBufRRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const pendingAudioSeekRef = useRef<number | null>(null);
  const mixBuildVersionRef = useRef(0);
  const autoPlayAfterReloadRef = useRef(false);

  // Refs synced for rAF loop & keyboard shortcut handler
  const reviewLoopRef = useRef<ReviewLoop | null>(null);
  reviewLoopRef.current = reviewLoop;
  const isLoopingRef = useRef(false);
  isLoopingRef.current = isLooping;
  const durationRef = useRef(0);
  durationRef.current = durationSec;
  const masteringRef = useRef(mastering);
  masteringRef.current = mastering;
  const masterDbRef = useRef(masterDb);
  masterDbRef.current = masterDb;
  const masterMutedRef = useRef(masterMuted);
  masterMutedRef.current = masterMuted;
  const playheadRef = useRef(playheadSec);
  playheadRef.current = playheadSec;

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((text: string, kind: 'error' | 'info' = 'info') => {
    setToast({ text, kind });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, kind === 'error' ? 6000 : 3200);
  }, []);

  // Ensure live Web Audio graph is initialized on user gesture
  const ensureAudioGraph = useCallback(async () => {
    const el = audioElRef.current;
    if (!el) return null;

    if (!audioCtxRef.current) {
      const Ctor = getAudioContextConstructor();
      const ctx = new Ctor();
      audioCtxRef.current = ctx;

      const source = ctx.createMediaElementSource(el);
      mediaSrcRef.current = source;

      const graph = buildMasteringGraph(ctx);
      graphRef.current = graph;

      const splitter = ctx.createChannelSplitter(2);
      const analyserL = ctx.createAnalyser();
      const analyserR = ctx.createAnalyser();
      analyserL.fftSize = 512;
      analyserR.fftSize = 512;
      analyserL.smoothingTimeConstant = 0.65;
      analyserR.smoothingTimeConstant = 0.65;
      analyserLRef.current = analyserL;
      analyserRRef.current = analyserR;
      timeBufLRef.current = new Float32Array(new ArrayBuffer(analyserL.fftSize * 4));
      timeBufRRef.current = new Float32Array(new ArrayBuffer(analyserR.fftSize * 4));

      source.connect(graph.input);
      graph.output.connect(splitter);
      splitter.connect(analyserL, 0);
      splitter.connect(analyserR, 1);
      graph.output.connect(ctx.destination);

      applyMasteringSettings(graph, masteringRef.current, masterDbRef.current, masterMutedRef.current, ctx.currentTime);
    }

    if (audioCtxRef.current.state === 'suspended') {
      try {
        await audioCtxRef.current.resume();
      } catch {
        // Ignore resume failure
      }
    }
    return audioCtxRef.current;
  }, []);

  // Live update of mastering DSP graph whenever knobs/faders/mute change
  useEffect(() => {
    const ctx = audioCtxRef.current;
    const graph = graphRef.current;
    if (!ctx || !graph) return;
    applyMasteringSettings(graph, mastering, masterDb, masterMuted, ctx.currentTime);
  }, [mastering, masterDb, masterMuted]);

  // Sync playbackRate & preservesPitch on <audio> element
  useEffect(() => {
    const el = audioElRef.current;
    if (!el) return;
    el.playbackRate = clamp(mastering.speed, 0.5, 2.0);
    const anyEl = el as HTMLAudioElement & {
      preservesPitch?: boolean;
      mozPreservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    if ('preservesPitch' in anyEl) anyEl.preservesPitch = mastering.preservePitch;
    if ('mozPreservesPitch' in anyEl) anyEl.mozPreservesPitch = mastering.preservePitch;
    if ('webkitPreservesPitch' in anyEl) anyEl.webkitPreservesPitch = mastering.preservePitch;
  }, [mastering.speed, mastering.preservePitch]);

  // Rebuild mixed preview WAV whenever tracks (or per-track vol/pan/mute/solo) change
  const trackMixKey = useMemo(() => {
    if (tracks.length === 0) return '';
    return tracks
      .map(
        (t) =>
          `${t.id}:${t.volumeDb}:${t.pan}:${t.muted ? 1 : 0}:${t.solo ? 1 : 0}:${t.clips
            .map((c) => `${c.id}@${c.startSec.toFixed(3)}`)
            .join(',')}`,
      )
      .join('|');
  }, [tracks]);

  useEffect(() => {
    const el = audioElRef.current;
    if (!el) return;

    if (tracks.length === 0 || !trackMixKey) {
      el.pause();
      el.removeAttribute('src');
      el.load();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      setIsPlaying(false);
      setSignalL(0);
      setSignalR(0);
      return;
    }

    const version = ++mixBuildVersionRef.current;
    const wasPlaying = !el.paused;
    const preserveTime = pendingAudioSeekRef.current ?? playheadRef.current;

    const timer = window.setTimeout(async () => {
      try {
        const mixed = await mixTracksToAudioBuffer(tracks, 44100);
        if (version !== mixBuildVersionRef.current) return;
        const wavBlob = audioBufferToWavBlob(mixed);
        const url = URL.createObjectURL(wavBlob);

        if (previewUrlRef.current) {
          URL.revokeObjectURL(previewUrlRef.current);
        }
        previewUrlRef.current = url;

        const targetSeek = pendingAudioSeekRef.current ?? preserveTime;
        pendingAudioSeekRef.current = clamp(targetSeek, 0, Math.max(0, mixed.duration - 0.01));
        autoPlayAfterReloadRef.current = wasPlaying || autoPlayAfterReloadRef.current;

        el.src = url;
        el.load();
      } catch (err) {
        if (version === mixBuildVersionRef.current) {
          showToast(err instanceof Error ? err.message : 'Preview mix failed.', 'error');
        }
      }
    }, 90);

    return () => {
      window.clearTimeout(timer);
    };
  }, [trackMixKey, tracks, showToast]);

  // Apply pendingAudioSeekRef as soon as preview WAV metadata loads
  useEffect(() => {
    const el = audioElRef.current;
    if (!el) return;

    const onLoadedMetadata = () => {
      el.playbackRate = clamp(masteringRef.current.speed, 0.5, 2.0);
      if (pendingAudioSeekRef.current !== null) {
        const target = clamp(pendingAudioSeekRef.current, 0, Math.max(0, el.duration || 0));
        pendingAudioSeekRef.current = null;
        try {
          el.currentTime = target;
        } catch {
          // Ignore seek errors on unready elements
        }
        setPlayheadSec(target);
      }
      if (autoPlayAfterReloadRef.current) {
        autoPlayAfterReloadRef.current = false;
        el.play().catch(() => {
          setIsPlaying(false);
        });
      }
    };

    const onEnded = () => {
      const rl = reviewLoopRef.current;
      if (rl) {
        el.currentTime = rl.startSec;
        el.play().catch(() => setIsPlaying(false));
      } else if (isLoopingRef.current) {
        el.currentTime = 0;
        el.play().catch(() => setIsPlaying(false));
      } else {
        setIsPlaying(false);
      }
    };

    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);

    el.addEventListener('loadedmetadata', onLoadedMetadata);
    el.addEventListener('ended', onEnded);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);

    return () => {
      el.removeEventListener('loadedmetadata', onLoadedMetadata);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
    };
  }, []);

  // Guarded requestAnimationFrame playback + dual-channel SIGNAL meter loop
  useEffect(() => {
    let rafId = 0;
    let lastPlayhead = playheadRef.current;
    let lastL = 0;
    let lastR = 0;

    const tick = () => {
      const el = audioElRef.current;
      const rl = reviewLoopRef.current;
      const m = masteringRef.current;

      if (el && !el.paused) {
        let cur = el.currentTime;

        // Strictly clamp playback inside green Review Loop when active
        if (rl && (cur >= rl.endSec - 0.01 || cur < rl.startSec - 0.05)) {
          cur = rl.startSec;
          try {
            el.currentTime = rl.startSec;
          } catch {
            // Ignore
          }
        } else if (isLoopingRef.current && durationRef.current > 0 && cur >= durationRef.current - 0.01) {
          cur = 0;
          try {
            el.currentTime = 0;
          } catch {
            // Ignore
          }
        }

        // Apply live Fade In / Fade Out envelope preview smoothly
        const dur = durationRef.current;
        if (dur > 0 && (m.fadeInSec > 0 || m.fadeOutSec > 0)) {
          let fadeG = 1;
          if (m.fadeInSec > 0 && cur < m.fadeInSec) {
            fadeG = Math.min(fadeG, clamp(cur / m.fadeInSec, 0, 1));
          }
          if (m.fadeOutSec > 0 && cur > dur - m.fadeOutSec) {
            fadeG = Math.min(fadeG, clamp((dur - cur) / m.fadeOutSec, 0, 1));
          }
          el.volume = clamp(fadeG, 0, 1);
        } else if (el.volume !== 1) {
          el.volume = 1;
        }

        if (Math.abs(cur - lastPlayhead) >= 0.01) {
          lastPlayhead = cur;
          setPlayheadSec(cur);
        }

        if (analyserLRef.current && analyserRRef.current && timeBufLRef.current && timeBufRRef.current) {
          const nextL = masterMutedRef.current
            ? 0
            : computePeakFromAnalyser(analyserLRef.current, timeBufLRef.current);
          const nextR = masterMutedRef.current
            ? 0
            : computePeakFromAnalyser(analyserRRef.current, timeBufRRef.current);
          if (Math.abs(nextL - lastL) >= 0.018) {
            lastL = nextL;
            setSignalL(nextL);
          }
          if (Math.abs(nextR - lastR) >= 0.018) {
            lastR = nextR;
            setSignalR(nextR);
          }
        }
      } else {
        // Decay meters smoothly back to 0 when stopped
        if (lastL > 0.005) {
          lastL = Math.max(0, lastL - 0.06);
          setSignalL(lastL);
        } else if (lastL !== 0) {
          lastL = 0;
          setSignalL(0);
        }
        if (lastR > 0.005) {
          lastR = Math.max(0, lastR - 0.06);
          setSignalR(lastR);
        } else if (lastR !== 0) {
          lastR = 0;
          setSignalR(0);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Cleanup object URLs & AudioContext on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, []);

  // Undo snapshot helper
  const pushUndoSnapshot = useCallback(() => {
    const snap: UndoSnapshot = {
      tracks,
      selectedTrackId,
      selectedClipId,
      playheadSec,
    };
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO - 1)), snap]);
    setRedoStack([]);
  }, [tracks, selectedTrackId, selectedClipId, playheadSec]);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [
        ...r.slice(-(MAX_UNDO - 1)),
        { tracks, selectedTrackId, selectedClipId, playheadSec },
      ]);
      setTracks(last.tracks);
      setSelectedTrackId(last.selectedTrackId);
      setSelectedClipId(last.selectedClipId);
      setPlayheadSec(last.playheadSec);
      pendingAudioSeekRef.current = last.playheadSec;
      setCutRange(null);
      return prev.slice(0, -1);
    });
  }, [tracks, selectedTrackId, selectedClipId, playheadSec]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [
        ...u.slice(-(MAX_UNDO - 1)),
        { tracks, selectedTrackId, selectedClipId, playheadSec },
      ]);
      setTracks(next.tracks);
      setSelectedTrackId(next.selectedTrackId);
      setSelectedClipId(next.selectedClipId);
      setPlayheadSec(next.playheadSec);
      pendingAudioSeekRef.current = next.playheadSec;
      setCutRange(null);
      return prev.slice(0, -1);
    });
  }, [tracks, selectedTrackId, selectedClipId, playheadSec]);

  // Helper to lock the green review loop centered around a splice seam
  const lockReviewLoopAt = useCallback(
    (centerSec: number, durOverride?: 2 | 5 | 10, maxDur?: number, label?: string) => {
      const totalDur = maxDur ?? durationRef.current;
      if (totalDur <= 0.05) return null;
      const winDur = durOverride ?? preferredLoopDur;
      const half = winDur / 2;
      let start = Math.max(0, centerSec - half);
      let end = Math.min(totalDur, start + winDur);
      if (end - start < winDur) {
        start = Math.max(0, end - winDur);
      }
      const loop: ReviewLoop = {
        startSec: Number(start.toFixed(3)),
        endSec: Number(end.toFixed(3)),
        centerSec: Number(clamp(centerSec, 0, totalDur).toFixed(3)),
        durationSec: winDur,
        label,
      };
      setReviewLoop(loop);
      pendingAudioSeekRef.current = loop.startSec;
      setPlayheadSec(loop.startSec);
      const el = audioElRef.current;
      if (el && el.readyState >= 1) {
        try {
          el.currentTime = loop.startSec;
        } catch {
          // Will apply via pendingAudioSeekRef on metadata load
        }
      }
      return loop;
    },
    [preferredLoopDur],
  );

  // Import uploaded audio files
  const importAudioFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setIsDecoding(true);
      const newTracks: Track[] = [];
      const errors: string[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const isAudio =
          file.type.startsWith('audio/') ||
          file.type === 'video/mp4' ||
          file.type === 'video/webm' ||
          ACCEPTED_AUDIO_EXTENSIONS.test(file.name);
        if (!isAudio && file.type) {
          errors.push(`"${file.name}" does not look like a supported audio file.`);
          continue;
        }
        try {
          const decoded = await decodeAudioFileSafely(file);
          const colorIdx = (tracks.length + newTracks.length) % TRACK_COLOR_ORDER.length;
          const trackId = createId('trk');
          const clipId = createId('clip');
          const niceName = cleanTrackName(file.name);
          newTracks.push({
            id: trackId,
            name: niceName,
            color: TRACK_COLOR_ORDER[colorIdx],
            volumeDb: 0,
            pan: 0,
            muted: false,
            solo: false,
            clips: [
              {
                id: clipId,
                name: niceName,
                buffer: decoded,
                startSec: 0,
                durationSec: decoded.duration,
                spliceCount: 0,
              },
            ],
          });
        } catch (err) {
          errors.push(err instanceof Error ? err.message : `Failed to load "${file.name}".`);
        }
      }

      if (newTracks.length > 0) {
        pushUndoSnapshot();
        setTracks((prev) => [...prev, ...newTracks]);
        const first = newTracks[0];
        setSelectedTrackId(first.id);
        setSelectedClipId(first.clips[0]?.id ?? null);
        if (tracks.length === 0) {
          setProjectName(first.name);
        }
        setMobileTab('timeline');
        showToast(
          newTracks.length === 1
            ? `Added "${newTracks[0].name}"`
            : `Added ${newTracks.length} audio tracks`,
        );
      }

      if (errors.length > 0) {
        showToast(errors[0], 'error');
      }

      setIsDecoding(false);
    },
    [tracks.length, pushUndoSnapshot, showToast],
  );

  // Safe file input handler: snapshot files BEFORE clearing value
  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.currentTarget.files ?? []);
    e.currentTarget.value = '';
    if (files.length > 0) {
      void importAudioFiles(files);
    }
  };

  // Drag & Drop handlers on entire workspace
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isDraggingFiles && e.dataTransfer.types.includes('Files')) {
      setIsDraggingFiles(true);
    }
  };
  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingFiles(false);
  };
  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) {
      void importAudioFiles(files);
    }
  };

  // Transport actions
  const handleSeek = useCallback((sec: number) => {
    const target = clamp(sec, 0, Math.max(0, durationRef.current));
    setPlayheadSec(target);
    const el = audioElRef.current;
    if (el && el.readyState >= 1) {
      try {
        el.currentTime = target;
      } catch {
        pendingAudioSeekRef.current = target;
      }
    } else {
      pendingAudioSeekRef.current = target;
    }
  }, []);

  const handleTogglePlay = useCallback(async () => {
    const el = audioElRef.current;
    if (!el || tracks.length === 0) return;

    await ensureAudioGraph();
    if (!el.paused) {
      el.pause();
    } else {
      const rl = reviewLoopRef.current;
      if (rl && (el.currentTime < rl.startSec || el.currentTime >= rl.endSec - 0.02)) {
        el.currentTime = rl.startSec;
      } else if (durationRef.current > 0 && el.currentTime >= durationRef.current - 0.02) {
        el.currentTime = 0;
      }
      el.playbackRate = clamp(masteringRef.current.speed, 0.5, 2.0);
      try {
        await el.play();
      } catch {
        showToast('Playback could not start. Tap Play again.', 'error');
      }
    }
  }, [tracks.length, ensureAudioGraph, showToast]);

  const handleStop = useCallback(() => {
    const el = audioElRef.current;
    if (el) {
      el.pause();
    }
    const target = reviewLoopRef.current ? reviewLoopRef.current.startSec : 0;
    handleSeek(target);
  }, [handleSeek]);

  const handleSkip = useCallback(
    (delta: number) => {
      handleSeek(playheadRef.current + delta);
    },
    [handleSeek],
  );

  // Surgical editing actions
  const handleMarkIn = useCallback(() => {
    const t = playheadRef.current;
    setCutRange((prev) => {
      if (!prev) {
        return { startSec: t, endSec: Math.min(durationRef.current, t + 1.0) };
      }
      const nextEnd = Math.max(prev.endSec, t + 0.03);
      return { startSec: Math.min(t, prev.endSec - 0.03), endSec: Math.min(durationRef.current, nextEnd) };
    });
  }, []);

  const handleMarkOut = useCallback(() => {
    const t = playheadRef.current;
    setCutRange((prev) => {
      if (!prev) {
        return { startSec: Math.max(0, t - 1.0), endSec: t };
      }
      const nextStart = Math.min(prev.startSec, t - 0.03);
      return { startSec: Math.max(0, nextStart), endSec: Math.max(t, prev.startSec + 0.03) };
    });
  }, []);

  const handleChopAndJoin = useCallback(() => {
    if (!cutRange) return;
    const cutLen = cutRange.endSec - cutRange.startSec;
    if (cutLen < 0.02) return;

    pushUndoSnapshot();
    // Edit ALL tracks in sync for aligned multi-mic podcasts
    const result = chopAndJoinTracks(tracks, cutRange.startSec, cutRange.endSec, null);
    if (!result.didChop) {
      showToast('Nothing to chop in that range.', 'info');
      return;
    }

    const newDur = getTimelineDuration(result.tracks);
    setTracks(result.tracks);
    setCutRange(null);

    if (newDur <= 0.05) {
      setReviewLoop(null);
      setPlayheadSec(0);
      setSelectedClipId(null);
    } else {
      // Automatically lock green review loop centered right on splice seam
      const loop = lockReviewLoopAt(result.seamSec, preferredLoopDur, newDur, 'Splice review');
      showToast(
        `Chopped ${cutLen.toFixed(2)}s & joined cleanly${loop ? ` · Locked ${loop.durationSec}s review loop` : ''}`,
      );
    }
  }, [cutRange, tracks, pushUndoSnapshot, lockReviewLoopAt, preferredLoopDur, showToast]);

  const handleSplit = useCallback(() => {
    if (!selectedTrack) return;
    const { updatedTrack, rightClipId, didSplit } = splitTrackAtTime(selectedTrack, playheadRef.current);
    if (!didSplit) {
      showToast('Place playhead inside a clip (0.03s away from edges) to split.', 'info');
      return;
    }

    pushUndoSnapshot();
    const nextTracks = tracks.map((t) => (t.id === selectedTrack.id ? updatedTrack : t));
    const newDur = getTimelineDuration(nextTracks);
    setTracks(nextTracks);
    if (rightClipId) setSelectedClipId(rightClipId);
    lockReviewLoopAt(playheadRef.current, preferredLoopDur, newDur, 'Split review');
    showToast(`Split at ${playheadRef.current.toFixed(2)}s · Review loop locked`);
  }, [selectedTrack, tracks, pushUndoSnapshot, lockReviewLoopAt, preferredLoopDur, showToast]);

  const handleDeleteClipAndJoin = useCallback(() => {
    if (!selectedTrackId || !selectedClipId) return;
    const res = deleteClipAndJoin(tracks, selectedTrackId, selectedClipId);
    if (!res.didDelete) return;

    pushUndoSnapshot();
    const newDur = getTimelineDuration(res.tracks);
    setTracks(res.tracks);
    setSelectedClipId(null);
    if (newDur <= 0.05) {
      setReviewLoop(null);
      setPlayheadSec(0);
    } else {
      lockReviewLoopAt(res.seamSec, preferredLoopDur, newDur, 'Delete review');
      showToast('Clip removed & joined cleanly · Review loop locked');
    }
  }, [selectedTrackId, selectedClipId, tracks, pushUndoSnapshot, lockReviewLoopAt, preferredLoopDur, showToast]);

  const handleJoinAll = useCallback(() => {
    if (!selectedTrack) return;
    const res = joinAllClipsOnTrack(selectedTrack);
    if (!res.didJoin) return;
    pushUndoSnapshot();
    setTracks((prev) => prev.map((t) => (t.id === selectedTrack.id ? res.updatedTrack : t)));
    setSelectedClipId(res.updatedTrack.clips[0]?.id ?? null);
    showToast(`Merged all clips on "${selectedTrack.name}"`);
  }, [selectedTrack, pushUndoSnapshot, showToast]);

  const handleRemoveSilence = useCallback(() => {
    if (tracks.length === 0) return;
    const targets = selectedTrack ? [selectedTrack] : tracks;
    let totalSaved = 0;
    let totalCuts = 0;
    const nextTracks = tracks.map((t) => {
      if (!targets.some((tar) => tar.id === t.id)) return t;
      const res = removeSilencesFromTrack(t, 0.65, -40, 0.16);
      totalSaved += res.removedSec;
      totalCuts += res.cutsCount;
      return res.updatedTrack;
    });

    if (totalCuts === 0) {
      showToast('No long silences (>0.65s below -40 dB) found.', 'info');
      return;
    }

    pushUndoSnapshot();
    setTracks(nextTracks);
    setCutRange(null);
    showToast(`Removed ${totalCuts} silence${totalCuts === 1 ? '' : 's'} (${totalSaved.toFixed(2)}s saved)`);
  }, [tracks, selectedTrack, pushUndoSnapshot, showToast]);

  const handleAutoLevel = useCallback(() => {
    if (tracks.length === 0) return;
    pushUndoSnapshot();
    setTracks((prev) => computeAutoLevelTracks(prev, -1.0));
    showToast('Auto-leveled tracks to −1.0 dB peak');
  }, [tracks.length, pushUndoSnapshot, showToast]);

  // Review loop controls
  const handleToggleReviewLoop = useCallback(() => {
    if (reviewLoop) {
      setReviewLoop(null);
    } else if (durationRef.current > 0.05) {
      lockReviewLoopAt(playheadRef.current, preferredLoopDur);
    }
  }, [reviewLoop, lockReviewLoopAt, preferredLoopDur]);

  const handleSetReviewLoopDuration = useCallback(
    (dur: 2 | 5 | 10) => {
      setPreferredLoopDur(dur);
      if (durationRef.current > 0.05) {
        const center = reviewLoop ? reviewLoop.centerSec : playheadRef.current;
        lockReviewLoopAt(center, dur);
      }
    },
    [reviewLoop, lockReviewLoopAt],
  );

  const handleSaveCutUnlock = useCallback(() => {
    if (!reviewLoop) return;
    setReviewLoop(null);
    showToast('Cut saved · Review loop unlocked');
  }, [reviewLoop, showToast]);

  // Track controls
  const handleRemoveTrack = useCallback(
    (trackId: string) => {
      pushUndoSnapshot();
      setTracks((prev) => {
        const next = prev.filter((t) => t.id !== trackId);
        if (next.length === 0) {
          setReviewLoop(null);
          setCutRange(null);
          setPlayheadSec(0);
          setSelectedTrackId(null);
          setSelectedClipId(null);
        } else if (selectedTrackId === trackId) {
          setSelectedTrackId(next[0].id);
          setSelectedClipId(next[0].clips[0]?.id ?? null);
        }
        return next;
      });
    },
    [pushUndoSnapshot, selectedTrackId],
  );

  const handleClearAllTracks = useCallback(() => {
    if (tracks.length === 0) return;
    const el = audioElRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setTracks([]);
    setUndoStack([]);
    setRedoStack([]);
    setSelectedTrackId(null);
    setSelectedClipId(null);
    setCutRange(null);
    setReviewLoop(null);
    setPlayheadSec(0);
    setIsPlaying(false);
    setSignalL(0);
    setSignalR(0);
    setMobileTab('timeline');
    showToast('Cleared all tracks');
  }, [tracks.length, showToast]);

  // Mastering parameter helpers
  const updateMastering = useCallback((patch: Partial<MasteringSettings>) => {
    setMastering((prev) => ({ ...prev, ...patch }));
  }, []);

  const applyPreset = useCallback((key: PresetKey) => {
    const def = PODCAST_PRESETS.find((p) => p.key === key);
    if (!def) return;
    setActivePreset(key);
    setMastering((prev) => ({
      ...prev,
      ...def.settings,
      fxEnabled: key !== 'bypass',
    }));
  }, []);

  // MP3 Export
  const handleExportMp3 = useCallback(async () => {
    if (tracks.length === 0 || isExporting) return;
    setIsExporting(true);
    setExportProgress(2);
    setExportStage('Preparing mix…');
    try {
      const mp3Blob = await exportProjectToMp3(
        tracks,
        mastering,
        masterDb,
        masterMuted,
        bitrate,
        ({ percent, stage }) => {
          setExportProgress(percent);
          setExportStage(stage);
        },
      );
      const safeName = (projectName || 'podcast-mix')
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'podcast-mix';
      const url = URL.createObjectURL(mp3Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}.mp3`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast(`Exported "${safeName}.mp3" (${bitrate} kbps)`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'MP3 export failed.', 'error');
    } finally {
      window.setTimeout(() => {
        setIsExporting(false);
        setExportProgress(0);
        setExportStage('');
      }, 600);
    }
  }, [tracks, isExporting, mastering, masterDb, masterMuted, bitrate, projectName, showToast]);

  // Ref-backed keyboard shortcuts (listener bound only once per hasTracks change)
  const hasTracks = tracks.length > 0;
  const shortcutsRef = useRef({
    handleTogglePlay,
    handleUndo,
    handleRedo,
    handleSplit,
    handleMarkIn,
    handleMarkOut,
    handleSkip,
    handleChopAndJoin,
  });
  shortcutsRef.current = {
    handleTogglePlay,
    handleUndo,
    handleRedo,
    handleSplit,
    handleMarkIn,
    handleMarkOut,
    handleSkip,
    handleChopAndJoin,
  };

  useEffect(() => {
    if (!hasTracks) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.getAttribute('role') === 'slider' ||
          target.isContentEditable)
      ) {
        return;
      }

      const s = shortcutsRef.current;
      if (e.code === 'Space') {
        e.preventDefault();
        void s.handleTogglePlay();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.handleRedo();
        else s.handleUndo();
      } else if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        s.handleSplit();
      } else if (e.key === '[') {
        e.preventDefault();
        s.handleMarkIn();
      } else if (e.key === ']') {
        e.preventDefault();
        s.handleMarkOut();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        s.handleSkip(e.shiftKey ? -0.05 : -1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        s.handleSkip(e.shiftKey ? 0.05 : 1);
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && !e.metaKey && !e.ctrlKey) {
        s.handleChopAndJoin();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasTracks]);

  // Shared Console Sub-Panels
  const mixerPanel = (compact: boolean) => (
    <div className="hardware-chassis rounded-xl p-2.5 flex flex-col gap-2.5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <span className="text-[10px] font-bold tracking-[0.14em] text-zinc-400">
          CONSOLE MIXER
        </span>

        {/* Quick trims -3 / 0 / +3 / +6 dB + Auto-Level -1 dB */}
        <div className="flex items-center gap-1 flex-wrap">
          {([-3, 0, 3, 6] as const).map((trim) => (
            <button
              key={trim}
              type="button"
              disabled={!selectedTrack}
              onClick={() => {
                if (!selectedTrack) return;
                pushUndoSnapshot();
                setTracks((prev) =>
                  prev.map((t) => (t.id === selectedTrack.id ? { ...t, volumeDb: trim } : t)),
                );
              }}
              className="silicon-btn h-6 px-2 rounded text-[10px] font-mono-tabular font-semibold text-zinc-300 hover:text-white cursor-pointer disabled:opacity-35"
            >
              {trim > 0 ? `+${trim}` : trim} dB
            </button>
          ))}
          <button
            type="button"
            disabled={tracks.length === 0}
            onClick={handleAutoLevel}
            className="h-6 px-2 rounded bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 text-[10px] font-semibold hover:bg-emerald-500/30 cursor-pointer disabled:opacity-35"
          >
            Auto-Level −1 dB
          </button>
        </div>
      </div>

      <div className="flex items-stretch gap-2 overflow-x-auto studio-scroll pb-1">
        {tracks.length === 0 ? (
          <div className="flex-1 min-w-[160px] rounded-xl border border-dashed border-white/10 flex items-center justify-center p-4 text-xs text-zinc-500">
            Channel faders appear when tracks are loaded
          </div>
        ) : (
          tracks.map((track) => (
            <MixerFader
              key={track.id}
              label={track.name}
              volumeDb={track.volumeDb}
              onChangeDb={(db) =>
                setTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, volumeDb: db } : t)))
              }
              muted={track.muted}
              onToggleMute={() =>
                setTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, muted: !t.muted } : t)))
              }
              solo={track.solo}
              onToggleSolo={() =>
                setTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, solo: !t.solo } : t)))
              }
              accentColor={TRACK_PALETTES[track.color].accentHex}
              selected={track.id === selectedTrack?.id}
              onSelect={() => setSelectedTrackId(track.id)}
              compact={compact}
            />
          ))
        )}

        <div className="w-px bg-white/[0.08] shrink-0 mx-0.5" />

        {/* MASTER fader (crimson cap) */}
        <MixerFader
          label="MASTER"
          volumeDb={masterDb}
          onChangeDb={setMasterDb}
          muted={masterMuted}
          onToggleMute={() => setMasterMuted((m) => !m)}
          isMaster
          compact={compact}
        />

        {/* Dual-channel 16-row SIGNAL LED ladder */}
        <SignalMeter levelL={signalL} levelR={signalR} compact={compact} />
      </div>
    </div>
  );

  const dialAndFxPanel = (
    <div className="flex flex-col gap-2.5">
      {/* Large Analog Speed Dialer */}
      <div className="hardware-chassis rounded-xl p-3 flex flex-col items-center gap-2.5">
        <div className="w-full flex items-center justify-between">
          <span className="text-[10px] font-bold tracking-[0.14em] text-zinc-400">
            ANALOG SPEED DIALER
          </span>
          <button
            type="button"
            onClick={() => updateMastering({ speed: 1.0 })}
            className="text-[10px] font-mono-tabular text-zinc-400 hover:text-amber-300 cursor-pointer"
          >
            Reset 1.00x
          </button>
        </div>

        <RotaryKnob
          label="SPEED"
          sublabel="0.50x – 2.00x"
          value={mastering.speed}
          min={0.5}
          max={2.0}
          step={0.01}
          defaultValue={1.0}
          onChange={(speed) => updateMastering({ speed })}
          formatValue={(v) => `${v.toFixed(2)}x`}
          accentColor="#f59e0b"
          size={118}
          variant="dialer"
        />

        <label className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0c0c10] border border-white/[0.07] cursor-pointer">
          <span className="text-[11px] font-medium text-zinc-300">Preserve natural voice pitch</span>
          <input
            type="checkbox"
            checked={mastering.preservePitch}
            onChange={(e) => updateMastering({ preservePitch: e.target.checked })}
            className="w-4 h-4 accent-amber-400 cursor-pointer"
          />
        </label>
      </div>

      {/* Podcast Mastering Rack: 2x3 Hardware Rotary Encoder Bank + Presets */}
      <div className="hardware-chassis rounded-xl p-3 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold tracking-[0.14em] text-zinc-400">
            MASTERING DSP
          </span>
          <button
            type="button"
            onClick={() => updateMastering({ fxEnabled: !mastering.fxEnabled })}
            className={`h-7 px-2.5 rounded-lg text-[10px] font-bold tracking-wider border transition-colors cursor-pointer ${
              mastering.fxEnabled
                ? 'bg-emerald-500/20 border-emerald-400/65 text-emerald-200 shadow-[0_0_8px_rgba(16,185,129,0.28)]'
                : 'silicon-btn text-zinc-400'
            }`}
          >
            {mastering.fxEnabled ? 'FX ON' : 'RAW'}
          </button>
        </div>

        {/* 2x3 Rotary Encoder Knobs */}
        <div className="grid grid-cols-3 gap-x-2 gap-y-3 justify-items-center py-1">
          <RotaryKnob
            label="GAIN"
            sublabel="Input"
            value={mastering.gainDb}
            min={-12}
            max={12}
            step={0.5}
            defaultValue={0}
            bipolar
            accentColor="#f97316"
            size={62}
            disabled={!mastering.fxEnabled}
            onChange={(gainDb) => updateMastering({ gainDb })}
            formatValue={(v) => `${formatDb(v)} dB`}
          />
          <RotaryKnob
            label="WARMTH"
            sublabel="135 Hz"
            value={mastering.warmth}
            min={0}
            max={100}
            step={1}
            defaultValue={0}
            accentColor="#fbbf24"
            size={62}
            disabled={!mastering.fxEnabled}
            onChange={(warmth) => updateMastering({ warmth })}
            formatValue={(v) => `${Math.round(v)}%`}
          />
          <RotaryKnob
            label="CLARITY"
            sublabel="3.1 / 10k"
            value={mastering.clarity}
            min={0}
            max={100}
            step={1}
            defaultValue={0}
            accentColor="#38bdf8"
            size={62}
            disabled={!mastering.fxEnabled}
            onChange={(clarity) => updateMastering({ clarity })}
            formatValue={(v) => `${Math.round(v)}%`}
          />
          <RotaryKnob
            label="COMP"
            sublabel="Dynamics"
            value={mastering.comp}
            min={0}
            max={100}
            step={1}
            defaultValue={0}
            accentColor="#a78bfa"
            size={62}
            disabled={!mastering.fxEnabled}
            onChange={(comp) => updateMastering({ comp })}
            formatValue={(v) => `${Math.round(v)}%`}
          />
          <RotaryKnob
            label="NOISE"
            sublabel="HPF + Gate"
            value={mastering.noise}
            min={0}
            max={100}
            step={1}
            defaultValue={0}
            accentColor="#34d399"
            size={62}
            disabled={!mastering.fxEnabled}
            onChange={(noise) => updateMastering({ noise })}
            formatValue={(v) => `${Math.round(v)}%`}
          />
          <RotaryKnob
            label="PAN"
            sublabel={selectedTrack ? selectedTrack.name.slice(0, 8) : 'Track'}
            value={selectedTrack ? Math.round(selectedTrack.pan * 100) : 0}
            min={-100}
            max={100}
            step={1}
            defaultValue={0}
            bipolar
            accentColor="#fb7185"
            size={62}
            disabled={!selectedTrack}
            onChange={(val) => {
              if (!selectedTrack) return;
              const pan = clamp(val / 100, -1, 1);
              setTracks((prev) =>
                prev.map((t) => (t.id === selectedTrack.id ? { ...t, pan } : t)),
              );
            }}
            formatValue={(v) => (v === 0 ? 'C' : v < 0 ? `L${Math.abs(Math.round(v))}` : `R${Math.round(v)}`)}
          />
        </div>

        {/* Podcast Presets */}
        <div className="flex flex-wrap gap-1">
          {PODCAST_PRESETS.map((preset) => {
            const active =
              (preset.key === 'bypass' && !mastering.fxEnabled) ||
              (mastering.fxEnabled && activePreset === preset.key);
            return (
              <button
                key={preset.key}
                type="button"
                onClick={() => applyPreset(preset.key)}
                className={`h-7 px-2 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-amber-400/20 border-amber-400/65 text-amber-200'
                    : 'bg-[#0c0c10] border-white/[0.07] text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {/* Fade In / Fade Out sliders */}
        <div className="grid grid-cols-2 gap-3 pt-1 border-t border-white/[0.06]">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-zinc-400 font-medium">Fade In</span>
              <span className="font-mono-tabular text-zinc-200">{mastering.fadeInSec.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={0}
              max={3}
              step={0.1}
              value={mastering.fadeInSec}
              onChange={(e) => updateMastering({ fadeInSec: Number(e.target.value) })}
              className="studio-range w-full"
            />
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-zinc-400 font-medium">Fade Out</span>
              <span className="font-mono-tabular text-zinc-200">{mastering.fadeOutSec.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={0}
              max={3}
              step={0.1}
              value={mastering.fadeOutSec}
              onChange={(e) => updateMastering({ fadeOutSec: Number(e.target.value) })}
              className="studio-range w-full"
            />
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="fixed inset-0 h-[100dvh] w-full bg-[#0b0b0e] pb-[env(safe-area-inset-bottom)] flex flex-col overflow-hidden text-zinc-100"
    >
      {/* Hidden-accessible file input paired with native <label htmlFor> triggers (works reliably inside iframes & mobile) */}
      <input
        id="studio-audio-file-input"
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.m4a,.mp4,.aac,.ogg,.opus,.flac,.webm"
        onChange={handleFileInputChange}
        className="sr-only"
      />

      {/* Single preview audio element routed through real-time Web Audio mastering DSP */}
      <audio ref={audioElRef} preload="auto" className="hidden" />

      {/* Compact Top Header */}
      <header className="shrink-0 h-13 px-3 sm:px-4 border-b border-white/[0.075] bg-[#101015] flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center shrink-0 shadow-[0_0_12px_rgba(245,158,11,0.3)]">
            <Waves className="w-4 h-4 text-zinc-950 stroke-[2.5]" />
          </div>
          <input
            type="text"
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            aria-label="Project title"
            className="bg-transparent text-sm sm:text-base font-bold text-zinc-100 focus:outline-none focus:bg-white/[0.04] rounded px-1.5 py-0.5 truncate min-w-0 max-w-[160px] sm:max-w-[280px]"
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <label
            htmlFor="studio-audio-file-input"
            className="silicon-btn h-8 px-2.5 sm:px-3 rounded-lg text-xs font-semibold text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            {tracks.length > 0 ? <Plus className="w-3.5 h-3.5" /> : <Upload className="w-3.5 h-3.5" />}
            <span>{isDecoding ? 'Loading…' : tracks.length > 0 ? '+ Track' : 'Upload'}</span>
          </label>

          <button
            type="button"
            disabled={tracks.length === 0 || isExporting}
            onClick={() => {
              if (window.innerWidth < 1280) {
                setMobileTab('export');
              } else {
                void handleExportMp3();
              }
            }}
            className="h-8 px-2.5 sm:px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
          </button>
        </div>
      </header>

      {/* Main Console Workspace */}
      <main className="flex-1 min-h-0 flex flex-col xl:flex-row gap-2.5 p-2.5 sm:p-3 overflow-hidden">
        {/* Desktop Side-by-Side LEFT Column (Timeline + Mixer + Transport) */}
        <div
          className={`flex-1 min-w-0 min-h-0 flex-col gap-2.5 ${
            mobileTab === 'timeline' || mobileTab === 'mixer' ? 'flex' : 'hidden xl:flex'
          }`}
        >
          {/* Timeline shows always on desktop, and on 'timeline' tab on mobile */}
          <div
            className={`flex-1 min-h-0 flex-col ${
              mobileTab === 'timeline' ? 'flex' : 'hidden xl:flex'
            }`}
          >
            <Timeline
              tracks={tracks}
              durationSec={durationSec}
              playheadSec={playheadSec}
              selectedTrackId={selectedTrack?.id ?? null}
              selectedClipId={selectedClipId}
              cutRange={cutRange}
              reviewLoop={reviewLoop}
              isDecoding={isDecoding}
              onSeek={handleSeek}
              onSelectTrack={(id) => setSelectedTrackId(id)}
              onSelectClip={(trackId, clipId) => {
                setSelectedTrackId(trackId);
                setSelectedClipId(clipId);
              }}
              onToggleTrackMute={(trackId) =>
                setTracks((prev) =>
                  prev.map((t) => (t.id === trackId ? { ...t, muted: !t.muted } : t)),
                )
              }
              onToggleTrackSolo={(trackId) =>
                setTracks((prev) =>
                  prev.map((t) => (t.id === trackId ? { ...t, solo: !t.solo } : t)),
                )
              }
              onRemoveTrack={handleRemoveTrack}
              onChangeCutRange={setCutRange}
              onMarkIn={handleMarkIn}
              onMarkOut={handleMarkOut}
              onChopAndJoin={handleChopAndJoin}
              onSplit={handleSplit}
              onDeleteClipAndJoin={handleDeleteClipAndJoin}
              onJoinAll={handleJoinAll}
              onRemoveSilence={handleRemoveSilence}
              onToggleReviewLoop={handleToggleReviewLoop}
              onSetReviewLoopDuration={handleSetReviewLoopDuration}
              onSaveCutUnlock={handleSaveCutUnlock}
              onAutoLevel={handleAutoLevel}
            />
          </div>

          {/* Mixer Panel: compact strip on desktop, full scrollable view on mobile 'mixer' tab */}
          <div className={mobileTab === 'mixer' ? 'flex-1 overflow-y-auto studio-scroll' : 'hidden xl:block shrink-0'}>
            {mixerPanel(mobileTab !== 'mixer')}
          </div>

          {/* Silicon Transport Deck (visible on timeline & mixer tabs on mobile, always on desktop) */}
          <div className="shrink-0">
            <TransportDeck
              isPlaying={isPlaying}
              isLooping={isLooping}
              masterMuted={masterMuted}
              playheadSec={playheadSec}
              durationSec={durationSec}
              canUndo={undoStack.length > 0}
              canRedo={redoStack.length > 0}
              hasTracks={tracks.length > 0}
              speed={mastering.speed}
              onTogglePlay={() => void handleTogglePlay()}
              onStop={handleStop}
              onSkip={handleSkip}
              onNudge={(delta) => handleSeek(playheadRef.current + delta)}
              onToggleLoop={() => setIsLooping((l) => !l)}
              onToggleMute={() => setMasterMuted((m) => !m)}
              onUndo={handleUndo}
              onRedo={handleRedo}
            />
          </div>
        </div>

        {/* Desktop Side-by-Side RIGHT Rack (Speed Dialer + Knobs + Presets + MP3 Export) */}
        <aside
          className={`xl:w-[348px] 2xl:w-[372px] shrink-0 overflow-y-auto studio-scroll flex-col gap-2.5 ${
            mobileTab === 'dial' || mobileTab === 'export' ? 'flex flex-1 min-h-0' : 'hidden xl:flex'
          }`}
        >
          <div className={mobileTab === 'dial' ? 'block' : 'hidden xl:block'}>
            {dialAndFxPanel}
          </div>

          <div className={mobileTab === 'export' ? 'block' : 'hidden xl:block'}>
            <ExportRack
              projectName={projectName}
              onChangeProjectName={setProjectName}
              bitrate={bitrate}
              onChangeBitrate={setBitrate}
              durationSec={durationSec}
              speed={mastering.speed}
              trackCount={tracks.length}
              isExporting={isExporting}
              exportProgress={exportProgress}
              exportStage={exportStage}
              onExportMp3={() => void handleExportMp3()}
              onClearAllTracks={handleClearAllTracks}
            />
          </div>
        </aside>
      </main>

      {/* Mobile / Tablet Bottom 4-Tab Studio Switcher (< xl) */}
      <nav
        aria-label="Studio sections"
        className="xl:hidden shrink-0 h-14 px-2 border-t border-white/[0.08] bg-[#101015] grid grid-cols-4 items-center gap-1"
      >
        {(
          [
            { key: 'timeline', label: 'Timeline', Icon: Waves },
            { key: 'mixer', label: 'Mixer', Icon: Sliders },
            { key: 'dial', label: 'Dial & FX', Icon: Gauge },
            { key: 'export', label: 'Export', Icon: Sparkles },
          ] as const
        ).map(({ key, label, Icon }) => {
          const active = mobileTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setMobileTab(key)}
              className={`h-11 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                active
                  ? 'bg-white/[0.07] text-amber-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="text-[10px] font-semibold tracking-wide whitespace-nowrap">
                {label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Drag & Drop File Overlay */}
      {isDraggingFiles && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none">
          <div className="rounded-2xl border-2 border-dashed border-amber-400 bg-[#14141b]/95 px-10 py-8 flex flex-col items-center gap-3 text-center">
            <Upload className="w-8 h-8 text-amber-400" />
            <p className="text-base font-bold text-zinc-100">Drop audio files to import tracks</p>
            <p className="text-xs text-zinc-400">MP3, WAV, M4A, AAC, OGG, FLAC, WebM</p>
          </div>
        </div>
      )}

      {/* Toast Feedback Banner */}
      {toast && (
        <div
          role="status"
          className={`fixed top-15 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] px-3.5 py-2 rounded-xl border shadow-2xl flex items-center gap-2 text-xs font-medium backdrop-blur-md ${
            toast.kind === 'error'
              ? 'bg-rose-950/95 border-rose-400/60 text-rose-100'
              : 'bg-[#1a1a23]/95 border-emerald-400/45 text-zinc-100'
          }`}
        >
          {toast.kind === 'error' && <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />}
          <span className="truncate">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-zinc-400 hover:text-white p-0.5 cursor-pointer shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
