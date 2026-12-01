"use client";

import jsQR from "jsqr";
import { useEffect, useRef, useState } from "react";

import { analyzeAnswerGrid, type ScannedAnswer } from "@/lib/correction/analyze-answer-grid";
import { parseCorrectionQrPayload, type CorrectionQrPayload } from "@/lib/correction/qr-payload";

type ScanState = "empty" | "processing" | "complete";
type CameraStatus = "idle" | "requesting" | "scanning" | "move-closer" | "align-card" | "capturing";
type CameraZoomRange = { min: number; max: number; step: number };
type CameraScreenOrientation = ScreenOrientation & {
  lock?: (orientation: "landscape") => Promise<void>;
  unlock?: () => void;
};

const letters = "ABCDEFGH";

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Não consegui abrir esta imagem. Escolha outra foto."));
    image.src = url;
  });
}

function formatPoints(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

type DecodedQr = NonNullable<ReturnType<typeof jsQR>>;

function scanQrWithFallbacks(imageData: ImageData, sourceCanvas: HTMLCanvasElement): DecodedQr | null {
  const direct = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "attemptBoth" });
  if (direct) return direct;

  // On a full-page phone photo, zoom into overlapping regions where the answer
  // card is printed. This gives jsQR more pixels per module without changing
  // the coordinate plane used later to read the bubbles.
  const width = imageData.width;
  const height = imageData.height;
  const cropWidth = Math.round(width * 0.58);
  const cropHeight = Math.round(height * 0.26);
  const outputWidth = Math.min(1800, Math.round(cropWidth * 1.8));
  const outputHeight = Math.round(cropHeight * (outputWidth / cropWidth));
  const cropXs = [0.02, 0.22, 0.40].map((fraction) => Math.min(width - cropWidth, Math.round(width * fraction)));
  const cropYs = [0.08, 0.22, 0.36, 0.50, 0.64].map((fraction) => Math.min(height - cropHeight, Math.round(height * fraction)));
  const cropCanvas = document.createElement("canvas");
  cropCanvas.width = outputWidth;
  cropCanvas.height = outputHeight;
  const cropContext = cropCanvas.getContext("2d", { willReadFrequently: true });
  if (!cropContext) return null;

  for (const cropY of cropYs) {
    for (const cropX of cropXs) {
      cropContext.clearRect(0, 0, outputWidth, outputHeight);
      cropContext.drawImage(sourceCanvas, cropX, cropY, cropWidth, cropHeight, 0, 0, outputWidth, outputHeight);
      const cropData = cropContext.getImageData(0, 0, outputWidth, outputHeight);
      const decoded = jsQR(cropData.data, outputWidth, outputHeight, { inversionAttempts: "attemptBoth" });
      if (!decoded) continue;

      const mapPoint = (point: { x: number; y: number }) => ({
        x: cropX + point.x * (cropWidth / outputWidth),
        y: cropY + point.y * (cropHeight / outputHeight),
      });
      return {
        ...decoded,
        location: {
          ...decoded.location,
          topLeftCorner: mapPoint(decoded.location.topLeftCorner),
          topRightCorner: mapPoint(decoded.location.topRightCorner),
          bottomRightCorner: mapPoint(decoded.location.bottomRightCorner),
          bottomLeftCorner: mapPoint(decoded.location.bottomLeftCorner),
        },
      };
    }
  }
  return null;
}

export function CorrectionClient() {
  const [scanState, setScanState] = useState<ScanState>("empty");
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>("idle");
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState("");
  const [cameraMessage, setCameraMessage] = useState("");
  const [cameraZoomRange, setCameraZoomRange] = useState<CameraZoomRange | null>(null);
  const [cameraZoom, setCameraZoom] = useState(1);
  const [error, setError] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [photoName, setPhotoName] = useState("");
  const [payload, setPayload] = useState<CorrectionQrPayload | null>(null);
  const [readings, setReadings] = useState<ScannedAnswer[]>([]);
  const [alignmentWarning, setAlignmentWarning] = useState(false);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [manualOverrides, setManualOverrides] = useState<(number | null | undefined)[]>([]);
  const [studentName, setStudentName] = useState("");
  const previousUrl = useRef("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraOrientationLockedRef = useRef(false);
  const cameraFullscreenRef = useRef(false);
  const processFileRef = useRef<(file: File) => Promise<void>>(async () => undefined);

  function releaseCameraDisplayMode() {
    if (cameraOrientationLockedRef.current) {
      (screen.orientation as CameraScreenOrientation).unlock?.();
      cameraOrientationLockedRef.current = false;
    }
    if (cameraFullscreenRef.current && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    cameraFullscreenRef.current = false;
  }

  function stopCamera() {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    releaseCameraDisplayMode();
    setCameraStream(null);
    setCameraStatus("idle");
    setCameraMessage("");
    setCameraZoomRange(null);
  }

  useEffect(() => () => {
    if (previousUrl.current) URL.revokeObjectURL(previousUrl.current);
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    releaseCameraDisplayMode();
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    if (process.env.NODE_ENV === "development") {
      // A previous production service worker can serve stale Next.js chunks on
      // localhost. Remove it and reload once so development always uses the
      // server's current HTML and JavaScript.
      void (async () => {
        const registrations = await navigator.serviceWorker.getRegistrations();
        const removed = await Promise.all(registrations.map((registration) => registration.unregister()));
        if ("caches" in window) {
          const cacheNames = await caches.keys();
          await Promise.all(cacheNames.filter((name) => name.startsWith("avaliacoes-")).map((name) => caches.delete(name)));
        }
        const reloadKey = "correcao-dev-service-worker-cleared";
        if (removed.some(Boolean) && !sessionStorage.getItem(reloadKey)) {
          sessionStorage.setItem(reloadKey, "1");
          window.location.reload();
        }
      })();
      return;
    }

    void navigator.serviceWorker.register("/service-worker.js").catch(() => undefined);
  }, []);

  async function processFile(file: File) {
    stopCamera();
    setError("");
    setCameraError("");
    setPayload(null);
    setReadings([]);
    setAlignmentWarning(false);
    setAnswers([]);
    setManualOverrides([]);
    setScanState("processing");
    setPhotoName(file.name);
    if (previousUrl.current) URL.revokeObjectURL(previousUrl.current);
    const url = URL.createObjectURL(file);
    previousUrl.current = url;
    setPhotoUrl(url);

    try {
      const image = await loadImage(url);
      const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("O navegador não conseguiu preparar a foto para leitura.");
      context.drawImage(image, 0, 0, width, height);

      const imageData = context.getImageData(0, 0, width, height);
      const qr = scanQrWithFallbacks(imageData, canvas);
      if (!qr) throw new Error("Não encontrei um QR legível. Fotografe o cartão de perto e com foco. Se estiver usando o PDF na tela, amplie o cartão antes de capturar; o print da página inteira em zoom reduzido deixa o QR pequeno demais.");

      const parsedPayload = parseCorrectionQrPayload(qr.data);
      const result = await analyzeAnswerGrid(imageData, qr, parsedPayload);
      setPayload(parsedPayload);
      setReadings(result.readings);
      setAlignmentWarning(!result.markersLocated);
      setAnswers(result.readings.map((reading) => reading.selectedOption));
      setManualOverrides(result.readings.map(() => undefined));
      setScanState("complete");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível corrigir esta foto.");
      setScanState("empty");
    }
  }

  processFileRef.current = processFile;

  function processPhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void processFile(file);
  }

  async function startCamera() {
    setCameraError("");
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Este navegador não disponibiliza a câmera. Envie uma foto do cartão.");
      return;
    }

    setCameraStatus("requesting");
    setCameraMessage("Solicitando acesso à câmera…");
    try {
      let landscapeLocked = false;
      const orientation = screen.orientation as CameraScreenOrientation;
      if (typeof orientation?.lock === "function") {
        const isMobile = window.matchMedia("(max-width: 760px), (pointer: coarse)").matches;
        if (isMobile && !document.fullscreenElement && document.fullscreenEnabled && document.documentElement.requestFullscreen) {
          try {
            await document.documentElement.requestFullscreen();
            cameraFullscreenRef.current = true;
          } catch {
            // Some mobile browsers only allow orientation locking in fullscreen.
          }
        }
        try {
          await orientation.lock("landscape");
          cameraOrientationLockedRef.current = true;
          landscapeLocked = true;
        } catch {
          // The camera still works in portrait on browsers that cannot lock orientation.
        }
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      cameraStreamRef.current = stream;
      setCameraStream(stream);
      const track = stream.getVideoTracks()[0];
      const capabilities = track && typeof track.getCapabilities === "function"
        ? track.getCapabilities() as MediaTrackCapabilities & { zoom?: CameraZoomRange }
        : undefined;
      const zoomRange = capabilities?.zoom;
      let zoomSetupFailed = false;
      if (zoomRange && zoomRange.max > zoomRange.min) {
        const initialZoom = zoomRange.min;
        setCameraZoomRange(zoomRange);
        setCameraZoom(initialZoom);
        try {
          await track?.applyConstraints({ advanced: [{ zoom: initialZoom } as MediaTrackConstraintSet] });
        } catch {
          zoomSetupFailed = true;
        }
      } else {
        setCameraZoomRange(null);
        setCameraZoom(1);
      }
      setCameraStatus("scanning");
      setCameraMessage(zoomSetupFailed
        ? `Não foi possível ajustar o zoom desta câmera. Aponte para o cartão inteiro; a captura será automática quando o QR e as quatro marcas estiverem alinhados.${landscapeLocked ? "" : " Se possível, gire o celular para paisagem."}`
        : `Aponte para o cartão inteiro. A captura será automática quando o QR e as quatro marcas estiverem alinhados.${landscapeLocked ? "" : " Se possível, gire o celular para paisagem."}`);
    } catch (caught) {
      releaseCameraDisplayMode();
      setCameraStatus("idle");
      setCameraMessage("");
      const cameraException = caught instanceof DOMException ? caught.name : "";
      setCameraError(cameraException === "NotAllowedError"
        ? "O acesso à câmera foi negado. Permita o uso da câmera ou envie uma foto."
        : "Não foi possível iniciar a câmera. Confira a permissão ou envie uma foto.");
    }
  }

  async function changeCameraZoom(value: number) {
    setCameraZoom(value);
    const track = cameraStreamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({
        advanced: [{ zoom: value } as MediaTrackConstraintSet],
      });
    } catch {
      setCameraMessage("O zoom não está disponível nesta câmera. Aproxime o celular do cartão.");
    }
  }

  useEffect(() => {
    if (!cameraStream) return;
    const video = videoRef.current;
    if (!video) return;

    let active = true;
    let busy = false;
    let lastScanAt = 0;
    let stableFrames = 0;
    let stableToken = "";
    let frameId = 0;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) {
      setCameraError("O navegador não conseguiu preparar a câmera. Envie uma foto do cartão.");
      stopCamera();
      return;
    }

    video.srcObject = cameraStream;
    void video.play().catch(() => {
      setCameraError("Não foi possível reproduzir a câmera. Confira a permissão ou envie uma foto.");
      stopCamera();
    });

    const captureCurrentFrame = async () => {
      const captureCanvas = document.createElement("canvas");
      captureCanvas.width = video.videoWidth;
      captureCanvas.height = video.videoHeight;
      const captureContext = captureCanvas.getContext("2d");
      if (!captureContext || !captureCanvas.width || !captureCanvas.height) {
        throw new Error("Não consegui capturar a imagem da câmera. Tente enviar uma foto.");
      }
      captureContext.drawImage(video, 0, 0, captureCanvas.width, captureCanvas.height);
      const blob = await new Promise<Blob | null>((resolve) => captureCanvas.toBlob(resolve, "image/jpeg", 0.94));
      if (!blob) throw new Error("Não consegui salvar a captura da câmera. Tente enviar uma foto.");
      return new File([blob], `captura-cartao-${Date.now()}.jpg`, { type: "image/jpeg" });
    };

    const scanFrame = async (timestamp: number) => {
      if (!active) return;
      frameId = requestAnimationFrame(scanFrame);
      if (busy || timestamp - lastScanAt < 450 || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      busy = true;
      lastScanAt = timestamp;
      try {
        const scale = Math.min(1, 1800 / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
        const qr = scanQrWithFallbacks(imageData, canvas);
        if (!qr) {
          stableFrames = 0;
          stableToken = "";
          setCameraStatus("scanning");
          setCameraMessage("Procurando o QR. Aponte para o cartão e aproxime para deixá-lo nítido.");
          return;
        }

        let parsedPayload: CorrectionQrPayload;
        try {
          parsedPayload = parseCorrectionQrPayload(qr.data);
        } catch {
          stableFrames = 0;
          stableToken = "";
          setCameraStatus("scanning");
          setCameraMessage("Encontrei um QR, mas ele não pertence a este cartão. Enquadre o cartão da avaliação.");
          return;
        }

        const qrModuleCount = 17 + qr.version * 4;
        const qrEdge = (
          Math.hypot(qr.location.topRightCorner.x - qr.location.topLeftCorner.x, qr.location.topRightCorner.y - qr.location.topLeftCorner.y) +
          Math.hypot(qr.location.bottomRightCorner.x - qr.location.bottomLeftCorner.x, qr.location.bottomRightCorner.y - qr.location.bottomLeftCorner.y)
        ) / 2;
        if (qrEdge / qrModuleCount < 2) {
          stableFrames = 0;
          stableToken = "";
          setCameraStatus("move-closer");
          setCameraMessage("Aproxime o cartão para aumentar o QR e melhorar o foco.");
          return;
        }

        const grid = await analyzeAnswerGrid(imageData, qr, parsedPayload);
        if (!grid.markersLocated) {
          stableFrames = 0;
          stableToken = "";
          setCameraStatus("align-card");
          setCameraMessage("QR encontrado. Ajuste o enquadramento para mostrar também as quatro marcas pretas do cartão.");
          return;
        }

        if (stableToken === parsedPayload.token) stableFrames += 1;
        else {
          stableToken = parsedPayload.token;
          stableFrames = 1;
        }
        if (stableFrames < 3) {
          setCameraStatus("scanning");
          setCameraMessage("Cartão alinhado. Mantenha a câmera firme para a captura automática…");
          return;
        }

        setCameraStatus("capturing");
        setCameraMessage("Cartão reconhecido. Capturando…");
        const file = await captureCurrentFrame();
        active = false;
        stopCamera();
        void processFileRef.current(file);
      } catch {
        stableFrames = 0;
        stableToken = "";
        setCameraStatus("scanning");
        setCameraMessage("Ajuste o foco e mantenha o cartão inteiro visível.");
      } finally {
        busy = false;
      }
    };

    frameId = requestAnimationFrame(scanFrame);
    return () => {
      active = false;
      cancelAnimationFrame(frameId);
      video.pause();
      video.srcObject = null;
    };
  }, [cameraStream]);

  const effectiveAnswers = answers.map((answer, index) =>
    manualOverrides[index] === undefined ? answer : manualOverrides[index] ?? null,
  );
  const earnedCents = payload
    ? effectiveAnswers.reduce<number>((total, answer, index) => total + (answer === payload.correctOptions[index] ? payload.pointsInCents[index] : 0), 0)
    : 0;
  const totalCents = payload ? payload.pointsInCents.reduce<number>((total, points) => total + points, 0) : 0;
  const correctCount = payload
    ? effectiveAnswers.filter((answer, index) => answer === payload.correctOptions[index]).length
    : 0;
  const reviewCount = readings.filter((reading, index) =>
    manualOverrides[index] === undefined && (reading.confidence === "review" || reading.confidence === "multiple"),
  ).length;

  return (
    <div className="correction-workspace">
      <section className={`catalog-section correction-upload-card${cameraStream ? " camera-active" : ""}`}>
        <div className="catalog-section-heading">
          <span className="catalog-step">1</span>
          <div>
            <h2>Fotografe o cartão de respostas</h2>
            <p>Deixe visíveis o QR, as bolhas e as quatro marcas pretas. A foto é processada localmente. Para captura de tela, amplie o cartão antes de fotografar.</p>
          </div>
        </div>

        <div className="correction-capture-actions">
          {cameraStream ? (
            <button className="correction-camera-button secondary" type="button" onClick={stopCamera}>
              Parar câmera
            </button>
          ) : (
            <button className="correction-camera-button" type="button" onClick={startCamera} disabled={scanState === "processing" || cameraStatus === "requesting"}>
              {cameraStatus === "requesting" ? "Abrindo câmera…" : "Abrir câmera e ler automaticamente"}
            </button>
          )}
          <label className="correction-file-button">
            <span aria-hidden="true">▧</span>
            {scanState === "processing" ? "Lendo avaliação…" : "Tirar ou escolher foto"}
            <input type="file" accept="image/*" capture="environment" onChange={processPhoto} disabled={scanState === "processing"} />
          </label>
        </div>
        {cameraStream ? (
          <div className="correction-camera-preview" aria-label="Prévia da câmera">
            <video ref={videoRef} autoPlay muted playsInline />
            <div className="correction-camera-guide" aria-hidden="true" />
            <div className="correction-camera-overlay">
              {cameraZoomRange ? (
                <label className="correction-camera-zoom">
                  <span>Zoom <strong>{cameraZoom.toFixed(1)}×</strong></span>
                  <input
                    type="range"
                    min={cameraZoomRange.min}
                    max={cameraZoomRange.max}
                    step={cameraZoomRange.step || 0.1}
                    value={cameraZoom}
                    onChange={(event) => void changeCameraZoom(Number(event.target.value))}
                    aria-label="Ajustar zoom da câmera"
                  />
                </label>
              ) : null}
              {cameraMessage ? <p className="correction-camera-status" role="status">{cameraMessage}</p> : null}
              <button className="correction-camera-button secondary correction-camera-stop" type="button" onClick={stopCamera}>
                Parar câmera
              </button>
            </div>
          </div>
        ) : null}
        {cameraError ? <p className="flash-message error correction-error" role="alert">{cameraError}</p> : null}
        {photoName ? <span className="correction-photo-name">{photoName}</span> : null}
        {error ? <p className="flash-message error correction-error" role="alert">{error}</p> : null}
        {scanState === "processing" ? <p className="correction-processing" role="status">Lendo o QR e alinhando as marcas do cartão…</p> : null}
      </section>

      {photoUrl ? (
        <section className="correction-photo-preview" aria-label="Foto selecionada">
          <img src={photoUrl} alt="Foto do cartão de respostas selecionada para correção" />
        </section>
      ) : null}

      {scanState === "complete" && payload ? (
        <section className="catalog-section correction-result-card">
          <div className="catalog-section-heading">
            <span className="catalog-step">2</span>
            <div>
              <h2>Revise e confirme a correção</h2>
              <p>O QR identificou {payload.correctOptions.length} questões. Confira respostas marcadas para revisão antes de registrar a nota.</p>
            </div>
          </div>

          <label className="correction-student-name">Nome do aluno
            <input value={studentName} onChange={(event) => setStudentName(event.target.value)} placeholder="Digite o nome que aparece na prova" />
          </label>

          <div className="correction-score-panel" aria-live="polite">
            <div><span>Nota</span><strong>{formatPoints(earnedCents)} <small>/ {formatPoints(totalCents)}</small></strong></div>
            <div><span>Questões corretas</span><strong>{correctCount} <small>/ {payload.correctOptions.length}</small></strong></div>
            <div><span>Revisar</span><strong>{reviewCount}</strong></div>
          </div>

          {alignmentWarning ? (
            <p className="flash-message error correction-error" role="status">
              Não confirme a nota automaticamente: as marcas ficaram fracas nesta imagem. Confira e ajuste cada resposta abaixo.
            </p>
          ) : null}

          <div className="correction-answer-list">
            {payload.correctOptions.map((correctOption, index) => {
              const selectedOption = effectiveAnswers[index];
              const reading = readings[index];
              const isCorrect = selectedOption === correctOption;
              const unresolved = manualOverrides[index] === undefined &&
                (reading.confidence === "review" || reading.confidence === "multiple");
              const status = unresolved && reading.confidence === "multiple"
                ? "Mais de uma marca"
                : unresolved
                  ? "Revisar marcação"
                  : selectedOption === null
                    ? "Em branco"
                    : isCorrect ? "Correta" : "Incorreta";
              const statusClass = unresolved
                ? "needs-review"
                : selectedOption === null ? "is-blank" : isCorrect ? "is-correct" : "is-wrong";

              return (
                <article className={`correction-answer-row ${statusClass}`} key={index}>
                  <div className="correction-question-number">Questão {index + 1}</div>
                  <label>Resposta do aluno
                    <select
                      value={selectedOption ?? ""}
                      onChange={(event) => setManualOverrides((current) => current.map((answer, answerIndex) =>
                        answerIndex === index ? (event.target.value ? Number(event.target.value) : null) : answer,
                      ))}
                    >
                      <option value="">Em branco / não identificada</option>
                      {Array.from({ length: payload.alternativeCounts[index] }, (_, optionIndex) => (
                        <option key={optionIndex + 1} value={optionIndex + 1}>{letters[optionIndex]}</option>
                      ))}
                    </select>
                  </label>
                  <div className="correction-key-answer">Gabarito <strong>{letters[correctOption - 1]}</strong></div>
                  <div className="correction-points">{formatPoints(payload.pointsInCents[index])} pts</div>
                  <div className="correction-status">{status}</div>
                  {unresolved && selectedOption !== null ? (
                    <button className="correction-confirm-button" type="button" onClick={() => setManualOverrides((current) => current.map((answer, answerIndex) => answerIndex === index ? selectedOption : answer))}>
                      Confirmar leitura
                    </button>
                  ) : null}
                </article>
              );
            })}
          </div>
          <p className="correction-local-note">A nota é calculada neste aparelho. Esta versão ainda não salva resultados no sistema.</p>
        </section>
      ) : null}
    </div>
  );
}
