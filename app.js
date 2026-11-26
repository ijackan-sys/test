"use strict";

const NOTES = [
  { name: "C4", frequency: 261.63, syllable: "Do" },
  { name: "D4", frequency: 293.66, syllable: "Re" },
  { name: "E4", frequency: 329.63, syllable: "Mi" },
  { name: "F4", frequency: 349.23, syllable: "Fa" },
  { name: "G4", frequency: 392, syllable: "Sol" },
  { name: "A4", frequency: 440, syllable: "La" },
  { name: "B4", frequency: 493.88, syllable: "Si" },
  { name: "C5", frequency: 523.25, syllable: "Do" },
];
const FINGERS = [
  { name: "拇指", tip: 4, joint: 3 },
  { name: "食指", tip: 8, joint: 6 },
  { name: "中指", tip: 12, joint: 10 },
  { name: "無名指", tip: 16, joint: 14 },
  { name: "小指", tip: 20, joint: 18 },
];
const PLAY_ZONE_Y = 0.72;
const RELEASE_ZONE_Y = 0.62;
const KEY_NAMES = new Set(NOTES.map((note) => note.name));

const video = document.querySelector("#camera");
const canvas = document.querySelector("#camera-overlay");
const context = canvas.getContext("2d");
const panel = document.querySelector(".camera-panel");
const cameraButton = document.querySelector("#camera-button");
const cameraButtonLabel = document.querySelector("#camera-button-label");
const trackingState = document.querySelector("#tracking-state");
const handState = document.querySelector("#hand-state");
const noteName = document.querySelector("#note-name");
const noteHint = document.querySelector("#note-hint");
const keyboard = document.querySelector("#keyboard");

let cameraStream;
let hands;
let audioContext;
let framePending = false;
let isStarting = false;
let shouldStop = false;
let activeFingers = new Set();
let activeTimers = new Map();

function getAudioContext() {
  if (!audioContext) {
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) {
      throw new Error("這個瀏覽器不支援 Web Audio。");
    }
    audioContext = new AudioContextConstructor();
  }
  if (audioContext.state === "suspended") {
    audioContext.resume();
  }
  return audioContext;
}

function playNote(note) {
  const audio = getAudioContext();
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const now = audio.currentTime;

  oscillator.type = "triangle";
  oscillator.frequency.value = note.frequency;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.22, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.74);

  noteName.textContent = note.name;
  noteHint.textContent = `${note.syllable} · ${Math.round(note.frequency)} Hz`;
  highlightKey(note.name);
}

function highlightKey(name) {
  document.querySelectorAll(".white-key").forEach((key) => {
    key.classList.toggle("is-active", key.dataset.note === name);
  });

  const previousTimer = activeTimers.get(name);
  if (previousTimer) {
    clearTimeout(previousTimer);
  }
  activeTimers.set(
    name,
    setTimeout(() => {
      document.querySelector(`.white-key[data-note="${name}"]`)?.classList.remove("is-active");
      activeTimers.delete(name);
    }, 170),
  );
}

function drawResults(results) {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) {
    return;
  }

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  context.save();
  context.clearRect(0, 0, width, height);
  context.drawImage(results.image, 0, 0, width, height);

  const handsFound = results.multiHandLandmarks || [];
  handsFound.forEach((landmarks) => {
    drawConnections(landmarks, width, height);
    drawLandmarks(landmarks, width, height);
  });
  context.restore();

  updateHandState(handsFound);
  playHandNotes(handsFound);
}

function drawConnections(landmarks, width, height) {
  const connections = window.HAND_CONNECTIONS || [];
  context.lineWidth = Math.max(2, width / 360);
  context.strokeStyle = "rgba(120, 235, 196, 0.85)";
  connections.forEach(([start, end]) => {
    const first = landmarks[start];
    const second = landmarks[end];
    context.beginPath();
    context.moveTo(first.x * width, first.y * height);
    context.lineTo(second.x * width, second.y * height);
    context.stroke();
  });
}

function drawLandmarks(landmarks, width, height) {
  FINGERS.forEach((finger) => {
    const point = landmarks[finger.tip];
    context.beginPath();
    context.arc(point.x * width, point.y * height, Math.max(4, width / 65), 0, Math.PI * 2);
    context.fillStyle = point.y >= PLAY_ZONE_Y ? "#78ebc4" : "#f4f2ff";
    context.fill();
    context.lineWidth = Math.max(1, width / 450);
    context.strokeStyle = "rgba(18, 19, 27, 0.8)";
    context.stroke();
  });
}

function updateHandState(handsFound) {
  if (handsFound.length > 0) {
    handState.textContent = "已偵測到手部 · 伸出手指演奏";
    trackingState.textContent = "追蹤中";
  } else {
    handState.textContent = "將手掌完整放入鏡頭";
    trackingState.textContent = "尋找手部";
    activeFingers.clear();
  }
}

function playHandNotes(handsFound) {
  if (handsFound.length === 0) {
    return;
  }

  const active = new Set();

  handsFound.forEach((landmarks) => {
    FINGERS.forEach((finger) => {
      const tip = landmarks[finger.tip];
      const joint = landmarks[finger.joint];
      const isExtended =
        finger.name === "拇指"
          ? tip.y < joint.y - 0.015 || Math.abs(tip.x - joint.x) > 0.035
          : tip.y < joint.y - 0.015;
      const enteredPlayZone = tip.y >= PLAY_ZONE_Y && isExtended;
      const fingerId = `${finger.name}`;
      const wasActive = activeFingers.has(fingerId);

      if (enteredPlayZone) {
        active.add(fingerId);
        if (!wasActive) {
          const mirroredX = 1 - tip.x;
          const noteIndex = Math.max(0, Math.min(NOTES.length - 1, Math.floor(mirroredX * NOTES.length)));
          playNote(NOTES[noteIndex]);
        }
      } else if (wasActive && tip.y >= RELEASE_ZONE_Y) {
        active.add(fingerId);
      }
    });
  });

  activeFingers = active;
}

function createHandTracker() {
  if (!window.Hands) {
    throw new Error("MediaPipe Hands 尚未載入，請確認網路連線後重新整理頁面。");
  }
  const tracker = new window.Hands({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
  });
  tracker.setOptions({
    maxNumHands: 1,
    modelComplexity: 0,
    minDetectionConfidence: 0.65,
    minTrackingConfidence: 0.55,
  });
  tracker.onResults(drawResults);
  return tracker;
}

async function processFrames() {
  if (shouldStop || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || framePending) {
    return;
  }

  framePending = true;
  try {
    await hands.send({ image: video });
  } catch (error) {
    if (shouldStop) {
      return;
    }
    console.error("MediaPipe 手部追蹤失敗：", error);
    await stopCamera();
    trackingState.textContent = "追蹤暫停";
    handState.textContent = "手部追蹤發生問題，請重新啟動相機";
    return;
  } finally {
    framePending = false;
  }
  requestAnimationFrame(processFrames);
}

async function startCamera() {
  if (isStarting || cameraStream) {
    return;
  }
  isStarting = true;
  shouldStop = false;
  cameraButton.disabled = true;
  cameraButtonLabel.textContent = "準備中…";
  trackingState.textContent = "初始化中";

  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("此頁面無法存取相機。請用 HTTPS 網址開啟，或在本機 localhost 測試。");
    }
    getAudioContext();
    hands = createHandTracker();
    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
    });
    if (shouldStop) {
      cameraStream.getTracks().forEach((track) => track.stop());
      cameraStream = undefined;
      await hands.close();
      hands = undefined;
      return;
    }

    video.srcObject = cameraStream;
    await video.play();
    panel.classList.add("is-live");
    cameraButtonLabel.textContent = "關閉相機";
    trackingState.textContent = "尋找手部";
    handState.textContent = "將手掌完整放入鏡頭";
    requestAnimationFrame(processFrames);
  } catch (error) {
    if (hands) {
      await hands.close();
      hands = undefined;
    }
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      cameraStream = undefined;
    }
    trackingState.textContent = "無法啟動";
    handState.textContent = error.message || "相機啟動失敗，請檢查瀏覽器權限";
    noteHint.textContent = error.message || "請確認相機權限後再試";
    cameraButtonLabel.textContent = "重試相機";
    console.error("無法啟動空氣鋼琴：", error);
  } finally {
    isStarting = false;
    cameraButton.disabled = false;
  }
}

async function stopCamera() {
  shouldStop = true;
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = undefined;
  }
  video.srcObject = null;
  panel.classList.remove("is-live");
  activeFingers.clear();
  cameraButtonLabel.textContent = "啟動相機";
  trackingState.textContent = "尚未啟動";
  handState.textContent = "相機已關閉";
  if (hands) {
    const tracker = hands;
    hands = undefined;
    await tracker.close();
  }
}

cameraButton.addEventListener("click", () => {
  if (cameraStream || isStarting) {
    stopCamera();
  } else {
    startCamera();
  }
});

keyboard.addEventListener("pointerdown", (event) => {
  const key = event.target.closest(".white-key");
  if (!key || !KEY_NAMES.has(key.dataset.note)) {
    return;
  }
  const note = NOTES.find((item) => item.name === key.dataset.note);
  playNote(note);
});

window.addEventListener("pagehide", () => {
  shouldStop = true;
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
  }
});
