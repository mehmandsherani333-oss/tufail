let recognition;
let isRecording = false;
const files = [
    { name: 'manifest.json', desc: 'Main configuration and permissions' },
    { name: 'popup.html', desc: 'User Interface (UI) structure' },
    { name: 'popup.css', desc: 'Styling and Glassmorphism design' },
    { name: 'popup.js', desc: 'Core logic, Speech-to-Text & Snap' },
    { name: 'background.js', desc: 'Background service worker' }
];

document.addEventListener('DOMContentLoaded', () => {
    // Initial UI Setup
    loadNotes();
    renderFolderTree();

    // DETACH / POPOUT LOGIC
    if (window.location.search.includes('popout=true')) {
        document.getElementById('popoutBtn').style.display = 'none';
        document.body.style.width = '100%';
        document.body.style.minHeight = '100vh';
    }

    document.getElementById('popoutBtn')?.addEventListener('click', () => {
        chrome.windows.create({
            url: chrome.runtime.getURL("popup.html?popout=true"),
            type: "popup",
            width: 420,
            height: 620
        });
        window.close();
    });

    // Check Speech Recognition Support
    if (!('webkitSpeechRecognition' in window)) {
        document.getElementById('recordBtnText').innerText = "Speech Not Online/Supported";
        document.getElementById('startBtn').disabled = true;
    }
});

/* ===== TAB SYSTEM ===== */
window.switchTab = (tabName) => {
    // Buttons
    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    document.getElementById('tab' + tabName.charAt(0).toUpperCase() + tabName.slice(1)).classList.add('active');

    // Content
    document.querySelectorAll('.tab-content').forEach(content => content.classList.add('hidden'));
    document.getElementById('tab' + tabName.charAt(0).toUpperCase() + tabName.slice(1) + 'Content').classList.remove('hidden');
};

/* ===== VIDEO RECORDING & DEFERRED NOTES LOGIC ===== */
let mediaRecorder;
let recordedChunks = [];
let timerInterval;
let startTime;
let backgroundNotes = "";

window.toggleRecording = async () => {
    if (!isRecording) {
        if (!window.location.search.includes('popout=true')) {
            const warning = "⚠️ Zaroori Baat ⚠️\n\nAgar aap window badal kar YouTube par jayenge, to extension band ho jayegi. \n\nKya mein pehle iski alag choti Window (Popout) khol dun taake ye video dekhte huay peeche chalti rahay?";
            if (confirm(warning)) {
                const popoutBtn = document.getElementById('popoutBtn');
                if (popoutBtn) popoutBtn.click();
                return;
            }
        }

        try {
            // Screen + Audio Sharing (Optimized for Video/System Sound)
            const stream = await navigator.mediaDevices.getDisplayMedia({
                video: true,
                audio: {
                    echoCancellation: false, // Don't cancel the video sound
                    noiseSuppression: false,
                    autoGainControl: true
                }
            });

            // Sirf audio track nikalna
            const systemAudioTrack = stream.getAudioTracks()[0];

            if (systemAudioTrack) {
                console.log("System audio mil gayi!");
            } else {
                alert("Baraye meherbani 'Share System Audio' wala box tick karein.");
                stream.getTracks().forEach(t => t.stop());
                return;
            }

            recordedChunks = [];
            mediaRecorder = new MediaRecorder(stream, { mimeType: 'video/webm' });

            mediaRecorder.ondataavailable = (e) => {
                if (e.data.size > 0) recordedChunks.push(e.data);
            };

            mediaRecorder.onstop = () => {
                const blob = new Blob(recordedChunks, { type: 'video/webm' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = `Recorded_Video_${Date.now()}.webm`;
                a.click();

                // FINAL STEP: Process and format notes
                const formattedNotes = processTranscript(backgroundNotes);
                document.getElementById('notesArea').value = formattedNotes || "Recording complete! Video saved. (No speech detected)";
                saveInternal();
                showToast("✅ Video Saved & Notes Ready!");

                stream.getTracks().forEach(t => t.stop());
            };

            // Save stream globally for auto-snapshots
            window.activeStream = stream;
            setupAutoSnap();

            // Transcription in background
            backgroundNotes = "";
            const lang = document.getElementById('langSelect').value;
            recognition = new webkitSpeechRecognition();
            recognition.continuous = true;
            recognition.interimResults = false; // Only final results for accuracy
            recognition.lang = lang;

            recognition.onresult = (event) => {
                let interimTranscript = '';
                let finalTranscript = '';

                for (let i = event.resultIndex; i < event.results.length; ++i) {
                    const transcript = event.results[i][0].transcript;
                    if (event.results[i].isFinal) {
                        finalTranscript += transcript + ' ';
                    } else {
                        interimTranscript += transcript;
                    }
                }

                if (finalTranscript) {
                    backgroundNotes += finalTranscript;
                    document.getElementById('notesArea').value = backgroundNotes;
                    // Real-time persistence so notes aren't lost if popup closes
                    chrome.storage.local.set({
                        videoNotes: backgroundNotes,
                        lastSessionTime: Date.now()
                    });
                }

                // Show currently speaking text as a placeholder or in a separate label
                if (interimTranscript) {
                    document.getElementById('statusText').innerText = "Listening: " + interimTranscript;
                }
            };

            recognition.onend = () => {
                // Restart recognition if recording is still active (it can timeout on long pauses)
                if (isRecording) {
                    recognition.start();
                }
            };

            mediaRecorder.start();
            recognition.start();
            isRecording = true;
            startTime = Date.now();
            updateRecordingUI(true);
            startTimer();

        } catch (err) {
            console.error(err);
            alert("Please allow Screen/Audio sharing!");
        }
    } else {
        stopEverything();
    }
};

function setupAutoSnap() {
    const autoSnap = document.getElementById('autoSnapToggle').checked;
    if (autoSnap) {
        window.autoSnapInterval = setInterval(() => {
            if (isRecording) grabFrameFromStream(window.activeStream);
        }, 30000); // 30 seconds
    }
}

async function grabFrameFromStream(stream) {
    try {
        const videoTrack = stream.getVideoTracks()[0];
        const imageCapture = new ImageCapture(videoTrack);
        const bitmap = await imageCapture.grabFrame();
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        beautifySnapshot(dataUrl);
        showToast("📸 Auto-Snapshot Taken!");
    } catch (e) {
        console.error("Auto-snap failed", e);
    }
}

function stopEverything() {
    isRecording = false;
    updateRecordingUI(false);
    if (mediaRecorder) mediaRecorder.stop();
    if (recognition) recognition.stop();
    if (window.autoSnapInterval) clearInterval(window.autoSnapInterval);
    stopTimer();
}

function updateRecordingUI(active) {
    const btn = document.getElementById('startBtn');
    const timerBox = document.getElementById('recordingTimer');
    const dot = document.getElementById('statusDot');

    if (active) {
        btn.classList.add('active');
        btn.innerHTML = `<span class="record-icon">⏹</span> Stop & Get Notes`;
        timerBox.classList.remove('hidden');
        dot.classList.add('recording');
        document.getElementById('statusText').innerText = "Recording... (Use Popout for long videos)";

        // Reminder to use Popout
        if (!window.location.search.includes('popout=true')) {
            showToast("⚠️ Tip: Use 'Popout' at top-right to stay open!");
        }
    } else {
        btn.classList.remove('active');
        btn.innerHTML = `<span class="record-icon">🎥</span> Start Video Recording`;
        timerBox.classList.add('hidden');
        dot.classList.remove('recording');
        document.getElementById('statusText').innerText = "Ready";
    }
}

function startTimer() {
    timerInterval = setInterval(() => {
        const diff = Date.now() - startTime;
        const mins = String(Math.floor(diff / 60000)).padStart(2, '0');
        const secs = String(Math.floor((diff % 60000) / 1000)).padStart(2, '0');
        document.getElementById('timerText').innerText = `${mins}:${secs}`;
    }, 1000);
}

function stopTimer() {
    clearInterval(timerInterval);
}

/* ===== FOLDER TREE LOGIC ===== */
function renderFolderTree() {
    const tree = document.getElementById('folderTree');
    tree.innerHTML = '';
    files.forEach((file, index) => {
        const div = document.createElement('div');
        div.className = 'step';
        div.style.animationDelay = `${index * 0.1}s`;
        div.innerHTML = `
            <span class="step-num">${index + 1}</span>
            <span class="icon">${file.name.endsWith('.json') ? '⚙️' : file.name.endsWith('.html') ? '🌐' : '📜'}</span>
            <span class="file-name">${file.name}</span>
            <span class="file-desc">${file.desc}</span>
        `;
        tree.appendChild(div);
    });
}

/* ===== SNAPSHOT LOGIC (Entire Screen) ===== */
window.takeSnapshot = async () => {
    try {
        // ENTIRE SCREEN CAPTURE (For VLC, Desktop, Zoom, etc.)
        const stream = await navigator.mediaDevices.getDisplayMedia({
            video: { displaySurface: "monitor" },
            audio: false
        });

        const video = document.createElement('video');
        video.srcObject = stream;
        video.play();

        video.onloadedmetadata = () => {
            setTimeout(() => {
                const canvas = document.createElement('canvas');
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

                // Create BEAUTIFUL FRAME as before
                const dataUrl = canvas.toDataURL('image/png');
                beautifySnapshot(dataUrl);

                // Stop all tracks (close sharing)
                stream.getTracks().forEach(track => track.stop());
            }, 500); // Small delay to let sharing bar hide
        };
    } catch (err) {
        console.error("Oops: ", err);
        alert("Permission denied or cancelled!");
    }
};

function beautifySnapshot(dataUrl) {
    const img = new Image();
    img.onload = () => {
        const outCanvas = document.createElement('canvas');
        const padding = 60;
        outCanvas.width = img.width + padding * 2;
        outCanvas.height = img.height + padding * 2;
        const ctx = outCanvas.getContext('2d');

        // Elegant Gradient
        const grad = ctx.createLinearGradient(0, 0, outCanvas.width, outCanvas.height);
        grad.addColorStop(0, '#f83600');
        grad.addColorStop(1, '#f9d423');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);

        // Shadow & Rounded Image
        ctx.shadowColor = 'rgba(0,0,0,0.6)';
        ctx.shadowBlur = 40;
        ctx.beginPath();
        const r = 30;
        ctx.roundRect(padding, padding, img.width, img.height, r);
        ctx.clip();
        ctx.drawImage(img, padding, padding, img.width, img.height);

        const beautifulDataUrl = outCanvas.toDataURL('image/png');
        document.getElementById('previewImg').src = beautifulDataUrl;
        document.getElementById('capturePreview').classList.remove('hidden');
        switchTab('snap'); // Jump to snapshot tab to show result

        document.getElementById('downloadBtn').onclick = () => {
            const link = document.createElement('a');
            link.download = `Laptop_Snap_${Date.now()}.png`;
            link.href = beautifulDataUrl;
            link.click();
        };
    };
    img.src = dataUrl;
}

/* ===== SMART NOTES PROCESSING ===== */
function processTranscript(text) {
    if (!text) return "";

    // Simple logic to convert raw transcript into "Notes"
    // 1. Split into sentences
    const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];

    let structuredNotes = "📝 SMART NOTES - " + new Date().toLocaleTimeString() + "\n\n";
    structuredNotes += "SUMMARY:\n";

    // Add bullet points for longer transcripts
    if (sentences.length > 2) {
        sentences.forEach(s => {
            const clean = s.trim();
            if (clean.length > 5) {
                structuredNotes += "• " + clean.charAt(0).toUpperCase() + clean.slice(1) + "\n";
            }
        });
    } else {
        structuredNotes += text;
    }

    return structuredNotes;
}

/* ===== UTILITIES ===== */
function saveInternal() {
    const val = document.getElementById('notesArea').value;
    chrome.storage.local.set({ videoNotes: val });
}

function loadNotes() {
    chrome.storage.local.get(['videoNotes'], (res) => {
        if (res.videoNotes) {
            backgroundNotes = res.videoNotes;
            document.getElementById('notesArea').value = res.videoNotes;
        }
    });
}

window.clearNotes = () => {
    if (confirm("Delete all notes?")) {
        document.getElementById('notesArea').value = '';
        saveInternal();
    }
};

window.copyNotes = () => {
    const area = document.getElementById('notesArea');
    area.select();
    document.execCommand('copy');
    showToast("📋 Copied to clipboard!");
};

window.triggerFormat = () => {
    const val = document.getElementById('notesArea').value;
    if (val) {
        document.getElementById('notesArea').value = processTranscript(val.replace(/📝 SMART NOTES.*SUMMARY:\n/s, ''));
        showToast("✨ Notes Formatted!");
    }
};

window.saveNotes = () => {
    saveInternal();
    showToast("✅ Notes saved!");
};

function showToast(msg) {
    const toast = document.getElementById('toast');
    toast.innerText = msg;
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 2000);
}
