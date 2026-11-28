// ============================================================
// 1. CONFIGURATION
// ============================================================
const RENDER_TTS_API = "https://my-tts-api-kebt.onrender.com/speak";

const GITHUB_CONFIG = {
  owner: "sarfrazdeveloper",
  repo: "tech-interview-guide",
  dataPath: "tech_data.json",
  hindiDataPath: "tech_data_hindi.json",
  voicesPath: "voices_data.json",
  branch: "main"
};

let appData = {
  marks: {},
  readIds: [],
  questions: [],
  issues: {}
};

// Tracks active display language ('en' or 'hi') per question/issue card
const activeLangMap = {};
let myRecordedVoices = {};
let hasUnsavedVoices = false;
let currentModalIssueKey = null;

// ============================================================
// 2. AUTO-WAKE RENDER TTS SERVER
// ============================================================
async function wakeUpRenderServer() {
  const badge = document.getElementById("serverStatusBadge");
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 25000);
      const res = await fetch(`${RENDER_TTS_API}?voice=en-IN-NeerjaNeural&text=hello`, {
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (res.ok) {
        badge.textContent = "🟢 Microsoft Neural TTS Ready";
        badge.className = "badge bg-success";
        return;
      }
    } catch (e) {
      badge.textContent = `⏳ Waking Server (${attempt}/3)...`;
    }
  }
  badge.textContent = "🟡 Click Voice to Wake";
  badge.className = "badge bg-warning text-dark";
}

// ============================================================
// 3. GITHUB CLOUD LOAD & SAVE
// ============================================================
function getGitHubToken() {
  return localStorage.getItem("gh_pat_token") || "";
}

async function configureGitHubSettings() {
  const { value: token } = await Swal.fire({
    title: "GitHub Cloud Sync Setup",
    input: "password",
    inputLabel: "Apna GitHub Personal Access Token (PAT) dalein:",
    inputValue: getGitHubToken(),
    inputPlaceholder: "ghp_xxxxxxxxxxxxxxxxxxxx",
    showCancelButton: true,
    confirmButtonText: "Save Token"
  });

  if (token !== undefined) {
    localStorage.setItem("gh_pat_token", token.trim());
    Swal.fire("Saved!", "GitHub Token surakshit save ho gaya hai.", "success");
  }
}

function applyHindiDatasetToAppData(hindiJson) {
  if (!hindiJson) return;

  if (Array.isArray(hindiJson.questions)) {
    const hiById = {};
    hindiJson.questions.forEach((hq, idx) => {
      if (hq.id) hiById[hq.id] = hq;
      hiById[`__idx_${idx}`] = hq;
    });

    appData.questions = (appData.questions || []).map((q, idx) => {
      const match = hiById[q.id] || hiById[`__idx_${idx}`];
      if (match) {
        return {
          ...q,
          questionHi: match.question || q.questionHi || "",
          answerHi: match.answer || q.answerHi || ""
        };
      }
      return q;
    });
  }

  if (hindiJson.issues && typeof hindiJson.issues === "object") {
    appData.issues = appData.issues || {};
    Object.keys(hindiJson.issues).forEach(issueKey => {
      const hIssue = hindiJson.issues[issueKey];
      appData.issues[issueKey] = {
        ...(appData.issues[issueKey] || {}),
        titleHi: hIssue.title || (appData.issues[issueKey] && appData.issues[issueKey].titleHi) || "",
        contentHi: hIssue.content || (appData.issues[issueKey] && appData.issues[issueKey].contentHi) || ""
      };
    });
  }
}

async function loadDataFromGitHub() {
  const badge = document.getElementById("syncStatusBadge");
  try {
    const [dataRes, hindiRes, voiceRes] = await Promise.all([
      fetch(`${GITHUB_CONFIG.dataPath}?t=${Date.now()}`),
      fetch(`${GITHUB_CONFIG.hindiDataPath}?t=${Date.now()}`).catch(() => null),
      fetch(`${GITHUB_CONFIG.voicesPath}?t=${Date.now()}`).catch(() => null)
    ]);

    if (dataRes && dataRes.ok) {
      appData = await dataRes.json();
    }
    if (hindiRes && hindiRes.ok) {
      const hindiJson = await hindiRes.json();
      applyHindiDatasetToAppData(hindiJson);
    }
    if (dataRes && dataRes.ok) {
      localStorage.setItem("tech_backup_data", JSON.stringify(appData));
    }
    if (voiceRes && voiceRes.ok) {
      myRecordedVoices = await voiceRes.json();
      localStorage.setItem("tech_backup_voices", JSON.stringify(myRecordedVoices));
    }

    badge.textContent = "☁️ Synced with GitHub";
    badge.className = "badge bg-success";
  } catch (err) {
    const localData = localStorage.getItem("tech_backup_data");
    const localVoices = localStorage.getItem("tech_backup_voices");
    if (localData) appData = JSON.parse(localData);
    if (localVoices) myRecordedVoices = JSON.parse(localVoices);
    badge.textContent = "Offline Backup Loaded";
  }
  renderAccordion();
}

async function commitFileToGitHub(filePath, jsonObj, commitMsg, token) {
  const apiUrl = `https://api.github.com/repos/${GITHUB_CONFIG.owner}/${GITHUB_CONFIG.repo}/contents/${filePath}`;

  const getRes = await fetch(apiUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json"
    }
  });

  let sha = null;
  if (getRes.ok) {
    const fileInfo = await getRes.json();
    sha = fileInfo.sha;
  }

  const jsonString = JSON.stringify(jsonObj, null, 2);
  const base64Content = btoa(unescape(encodeURIComponent(jsonString)));

  const putRes = await fetch(apiUrl, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      message: commitMsg,
      content: base64Content,
      sha: sha,
      branch: GITHUB_CONFIG.branch
    })
  });

  if (!putRes.ok) {
    const errData = await putRes.json();
    throw new Error(errData.message || `Failed to save ${filePath}`);
  }
}

function stripHighlightSpans(htmlStr) {
  const div = document.createElement("div");
  div.innerHTML = htmlStr;
  div.querySelectorAll("span.tts-word").forEach(sp => {
    sp.replaceWith(document.createTextNode(sp.textContent));
  });
  div.normalize();
  return div.innerHTML;
}

async function saveToGitHubCloud() {
  // Capture inline edits & underlines for currently displayed language
  document.querySelectorAll("[data-q-index]").forEach(el => {
    const idx = parseInt(el.getAttribute("data-q-index"), 10);
    const qObj = appData.questions[idx];
    if (!qObj) return;
    const lang = activeLangMap[qObj.id] || "en";
    const cleanHtml = stripHighlightSpans(el.innerHTML);
    if (lang === "hi") {
      qObj.answerHi = cleanHtml;
    } else {
      qObj.answer = cleanHtml;
    }
  });

  const modalEl = document.getElementById("issueContent");
  if (currentModalIssueKey && appData.issues[currentModalIssueKey]) {
    const lang = activeLangMap[`issue_${currentModalIssueKey}`] || "en";
    const cleanHtml = stripHighlightSpans(modalEl.innerHTML);
    if (lang === "hi") {
      appData.issues[currentModalIssueKey].contentHi = cleanHtml;
    } else {
      appData.issues[currentModalIssueKey].content = cleanHtml;
    }
  }

  localStorage.setItem("tech_backup_data", JSON.stringify(appData));
  localStorage.setItem("tech_backup_voices", JSON.stringify(myRecordedVoices));

  let token = getGitHubToken();
  if (!token) {
    await configureGitHubSettings();
    token = getGitHubToken();
    if (!token) return;
  }

  const badge = document.getElementById("syncStatusBadge");
  badge.textContent = "⏳ Saving to GitHub...";
  badge.className = "badge bg-warning text-dark";

  try {
    await commitFileToGitHub(
      GITHUB_CONFIG.dataPath,
      appData,
      "Update Q&A (English + Hindi) and underlines",
      token
    );

    if (hasUnsavedVoices || Object.keys(myRecordedVoices).length > 0) {
      await commitFileToGitHub(
        GITHUB_CONFIG.voicesPath,
        myRecordedVoices,
        "Update recorded personal voices",
        token
      );
      hasUnsavedVoices = false;
    }

    badge.textContent = "✅ Saved on GitHub!";
    badge.className = "badge bg-success";
    Swal.fire(
      "Saved Permanently!",
      "Aapke English + Hindi answers, underlines aur recorded voices GitHub me permanently save ho gaye hain!",
      "success"
    );
  } catch (err) {
    badge.textContent = "❌ Sync Failed";
    badge.className = "badge bg-danger";
    Swal.fire("GitHub Sync Error", err.message, "error");
  }
}

// ============================================================
// 4. ONE-CLICK IMPORTER FOR OLD tech_2.html + FULL HINDI TRANSLATOR
// ============================================================
async function translateHtmlToHindiPreservingTags(htmlStr) {
  const container = document.createElement("div");
  container.innerHTML = htmlStr;

  // Collect all non-empty text nodes so HTML formatting (<b>, <code>, <span class="issue-link">) stays intact
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeValue && node.nodeValue.trim().length > 1) {
      textNodes.push(node);
    }
  }

  // Batch translate text nodes cleanly without shortening
  const separator = "\n|||\n";
  let batch = [];
  let batchLen = 0;

  async function flushBatch(nodesBatch) {
    if (nodesBatch.length === 0) return;
    const joined = nodesBatch.map(n => n.nodeValue.trim()).join(separator);
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=hi&dt=t&q=${encodeURIComponent(joined)}`;
      const res = await fetch(url);
      if (!res.ok) return;
      const data = await res.json();
      const translatedFull = data[0].map(item => item[0]).join("");
      const parts = translatedFull.split(/\s*\|\|\|\s*/);
      nodesBatch.forEach((n, idx) => {
        if (parts[idx]) {
          const leadingSpace = n.nodeValue.match(/^\s*/)[0];
          const trailingSpace = n.nodeValue.match(/\s*$/)[0];
          n.nodeValue = leadingSpace + parts[idx].trim() + trailingSpace;
        }
      });
    } catch (e) {
      console.warn("Translation batch warning:", e);
    }
  }

  for (const tn of textNodes) {
    const len = tn.nodeValue.length;
    if (batchLen + len > 1400 && batch.length > 0) {
      await flushBatch(batch);
      batch = [];
      batchLen = 0;
    }
    batch.push(tn);
    batchLen += len;
  }
  await flushBatch(batch);

  return container.innerHTML;
}

async function importFromOldTechHtml(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;

  try {
    const rawHtml = await file.text();
    const qMatch = rawHtml.match(/const\s+normalQuestions\s*=\s*(\[[\s\S]*?\]);\s*const\s+issueSolutions/);
    const iMatch = rawHtml.match(/const\s+issueSolutions\s*=\s*(\{[\s\S]*?\});\s*\/\/\s*={10,}/);

    if (!qMatch || !iMatch) {
      Swal.fire("Invalid File", "Is HTML file me normalQuestions ya issueSolutions nahi mile.", "error");
      return;
    }

    const parsedQuestions = new Function(`return ${qMatch[1]};`)();
    const parsedIssues = new Function(`return ${iMatch[1]};`)();

    const { isConfirmed } = await Swal.fire({
      title: `${parsedQuestions.length} Questions & ${Object.keys(parsedIssues).length} Popups Found!`,
      text: "Kya aap in sabhi ko Hindi translation ke saath database me import karna chahte hain? (Isme ~20-30 second lagenge)",
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Yes, Import & Translate All"
    });

    if (!isConfirmed) return;

    Swal.fire({
      title: "Importing & Translating to Hindi...",
      html: `<div id="importProgressText">0 / ${parsedQuestions.length} Questions processed...</div>`,
      allowOutsideClick: false,
      showConfirmButton: false,
      didOpen: () => Swal.showLoading()
    });

    const newQuestions = [];
    for (let i = 0; i < parsedQuestions.length; i++) {
      const q = parsedQuestions[i];
      document.getElementById("importProgressText").textContent =
        `Translating Question ${i + 1} of ${parsedQuestions.length}...`;

      const qHi = await translateHtmlToHindiPreservingTags(q.question);
      const ansHi = await translateHtmlToHindiPreservingTags(q.answer);

      newQuestions.push({
        id: `q_${i}`,
        question: q.question,
        questionHi: qHi,
        answer: q.answer,
        answerHi: ansHi
      });
    }

    const issueKeys = Object.keys(parsedIssues);
    const newIssues = {};
    for (let j = 0; j < issueKeys.length; j++) {
      const k = issueKeys[j];
      document.getElementById("importProgressText").textContent =
        `Translating Popup ${j + 1} of ${issueKeys.length} (${k})...`;

      const titleHi = await translateHtmlToHindiPreservingTags(parsedIssues[k].title);
      const contentHi = await translateHtmlToHindiPreservingTags(parsedIssues[k].content);

      newIssues[k] = {
        title: parsedIssues[k].title,
        titleHi: titleHi,
        content: parsedIssues[k].content,
        contentHi: contentHi
      };
    }

    appData.questions = newQuestions;
    appData.issues = newIssues;
    localStorage.setItem("tech_backup_data", JSON.stringify(appData));

    Swal.close();
    renderAccordion();

    const badge = document.getElementById("syncStatusBadge");
    badge.textContent = "Imported! Click Save All to GitHub";
    badge.className = "badge bg-warning text-dark";

    Swal.fire(
      "Import Complete!",
      `Saare ${newQuestions.length} Questions aur ${issueKeys.length} Popups English + Hindi me load ho gaye hain! Ab upar '☁️ Save All to GitHub' dabakar permanent save kar lein.`,
      "success"
    );
  } catch (err) {
    Swal.fire("Import Error", err.message, "error");
  } finally {
    inputEl.value = "";
  }
}

// ============================================================
// 5. LANGUAGE TOGGLE (DEFAULT ENGLISH <-> FULL HINDI)
// ============================================================
async function switchCardLanguage(qIndex, targetLang) {
  const item = appData.questions[qIndex];
  if (!item) return;

  // Save current inline edits before switching
  const ansBox = document.getElementById(`ans-wrap-${qIndex}`);
  if (ansBox) {
    const prevLang = activeLangMap[item.id] || "en";
    const cleanHtml = stripHighlightSpans(ansBox.innerHTML);
    if (prevLang === "hi") item.answerHi = cleanHtml;
    else item.answer = cleanHtml;
  }

  if (targetLang === "hi" && !item.answerHi) {
    try {
      const res = await fetch(`${GITHUB_CONFIG.hindiDataPath}?t=${Date.now()}`);
      if (res.ok) {
        const hindiJson = await res.json();
        applyHindiDatasetToAppData(hindiJson);
      }
    } catch (e) {
      console.warn("Could not load tech_data_hindi.json:", e);
    }
  }

  activeLangMap[item.id] = targetLang;
  stopAllAudio();
  renderAccordion(qIndex); // Keep this accordion open
}

async function switchIssueLanguage(issueKey, targetLang) {
  const issue = appData.issues[issueKey];
  if (!issue) return;

  const contentEl = document.getElementById("issueContent");
  const fullKey = `issue_${issueKey}`;
  if (contentEl) {
    const prevLang = activeLangMap[fullKey] || "en";
    const cleanHtml = stripHighlightSpans(contentEl.innerHTML);
    if (prevLang === "hi") issue.contentHi = cleanHtml;
    else issue.content = cleanHtml;
  }

  if (targetLang === "hi" && !issue.contentHi) {
    try {
      const res = await fetch(`${GITHUB_CONFIG.hindiDataPath}?t=${Date.now()}`);
      if (res.ok) {
        const hindiJson = await res.json();
        applyHindiDatasetToAppData(hindiJson);
      }
    } catch (e) {
      console.warn("Could not load tech_data_hindi.json:", e);
    }
  }

  activeLangMap[fullKey] = targetLang;
  stopAllAudio();
  showIssue(issueKey);
}

// ============================================================
// 6. WORD-BY-WORD HIGHLIGHTING + NEURAL / DEFAULT / MY VOICE
// ============================================================
let activeAudioObj = null;
let activePlayKey = null;
let playSessionId = 0;

// Wraps every visible word in <span class="tts-word"> without touching HTML tags
function wrapWordsForHighlighting(containerEl) {
  if (!containerEl) return [];
  // Clean existing word spans first
  containerEl.innerHTML = stripHighlightSpans(containerEl.innerHTML);

  const walker = document.createTreeWalker(containerEl, NodeFilter.SHOW_TEXT, null);
  const textNodes = [];
  let n;
  while ((n = walker.nextNode())) {
    if (n.nodeValue && n.nodeValue.trim().length > 0) {
      textNodes.push(n);
    }
  }

  let wordCounter = 0;
  textNodes.forEach(tNode => {
    const parts = tNode.nodeValue.split(/(\s+)/);
    const frag = document.createDocumentFragment();
    parts.forEach(part => {
      if (part.trim().length > 0) {
        const span = document.createElement("span");
        span.className = "tts-word";
        span.setAttribute("data-widx", wordCounter++);
        span.textContent = part;
        frag.appendChild(span);
      } else {
        frag.appendChild(document.createTextNode(part));
      }
    });
    tNode.parentNode.replaceChild(frag, tNode);
  });

  return Array.from(containerEl.querySelectorAll("span.tts-word"));
}

function clearAllWordHighlights() {
  document.querySelectorAll("span.tts-word.word-active").forEach(el => {
    el.classList.remove("word-active");
  });
}

function getSelectedVoiceShortName() {
  const val = document.getElementById("voiceSelector").value;
  const map = {
    "en-IN-NeerjaNeural": "Neerja",
    "en-IN-PrabhatNeural": "Prabhat",
    "en-US-JennyNeural": "Jenny",
    "en-US-GuyNeural": "Guy",
    "en-GB-SoniaNeural": "Sonia",
    "hi-IN-SwaraNeural": "Swara",
    "hi-IN-MadhurNeural": "Madhur"
  };
  return map[val] || "Neural AI";
}

function updateVoiceButtonLabels() {
  const shortName = getSelectedVoiceShortName();
  document.querySelectorAll(".neural-main-btn").forEach(btn => {
    const baseType = btn.getAttribute("data-btn-type") || "Answer";
    const newLabel = `🎙️ ${shortName} (${baseType})`;
    btn.setAttribute("data-orig-label", newLabel);
    if (!btn.classList.contains("btn-danger")) {
      btn.innerHTML = newLabel;
    }
  });
}

function formatChunkForNaturalSpeech(plainText) {
  return plainText
    .replace(/:/g, "... ")
    .replace(/—/g, "... ")
    .replace(/\(/g, "... ")
    .replace(/\)/g, "... ")
    .replace(/,\s+/g, ", ... ")
    .replace(/_{2,}/g, " dash ")
    .trim();
}

function stopAllAudio() {
  playSessionId++;
  if (activeAudioObj) {
    activeAudioObj.pause();
    activeAudioObj.currentTime = 0;
    activeAudioObj = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  activePlayKey = null;
  clearAllWordHighlights();
  document.getElementById("stopAudioBtn").classList.add("d-none");

  document.querySelectorAll(".audio-ctrl-btn").forEach(btn => {
    const origClass = btn.getAttribute("data-orig-class");
    const origLabel = btn.getAttribute("data-orig-label");
    if (origClass) btn.className = origClass;
    if (origLabel) btn.innerHTML = origLabel;
  });
}

function setButtonPlayingState(btnEl, label = "⏹ Stop") {
  if (!btnEl) return;
  btnEl.className = "btn btn-sm btn-danger fw-semibold audio-ctrl-btn";
  btnEl.innerHTML = label;
  document.getElementById("stopAudioBtn").classList.remove("d-none");
}

function getTargetContainerEl(key) {
  if (key.startsWith("q_")) {
    const idx = parseInt(key.replace("q_", ""), 10);
    return document.getElementById(`ans-wrap-${idx}`);
  }
  if (key.startsWith("issue_")) {
    return document.getElementById("issueContent");
  }
  return null;
}

// Groups word spans into ~25-word natural sentence chunks so audio & word highlights stay 100% synced
function buildWordChunks(wordSpans, maxWords = 26) {
  const chunks = [];
  let currentGroup = [];

  for (const span of wordSpans) {
    currentGroup.push(span);
    const wordText = span.textContent.trim();
    const endsSentence = /[.?!।:]$/.test(wordText);

    if ((endsSentence && currentGroup.length >= 6) || currentGroup.length >= maxWords) {
      chunks.push(currentGroup);
      currentGroup = [];
    }
  }
  if (currentGroup.length > 0) {
    chunks.push(currentGroup);
  }
  return chunks;
}

async function fetchNeuralAudioBlob(voice, text, session) {
  const url = `${RENDER_TTS_API}?voice=${encodeURIComponent(voice)}&text=${encodeURIComponent(text)}`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    if (session !== playSessionId) return null;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);

      if (!response.ok) throw new Error("Server waking");
      const blob = await response.blob();
      if (blob.size < 200) throw new Error("Empty audio");
      return URL.createObjectURL(blob);
    } catch (err) {
      if (attempt === 2) throw err;
      await new Promise(r => setTimeout(r, 2500));
    }
  }
  return null;
}

// MODE 1: Genuine Microsoft Neural Voice + Live Word Highlighting (English & Hindi)
async function playNaturalVoice(key, btnEl) {
  const fullKey = `neural_${key}`;
  if (activePlayKey === fullKey) {
    stopAllAudio();
    return;
  }

  stopAllAudio();
  activePlayKey = fullKey;
  const session = playSessionId;

  const containerEl = getTargetContainerEl(key);
  const wordSpans = wrapWordsForHighlighting(containerEl);
  const wordChunks = buildWordChunks(wordSpans, 26);

  if (wordChunks.length === 0) {
    stopAllAudio();
    return;
  }

  // Auto-select Hindi Neural voice if user switched card to Hindi while an English voice was chosen
  const currentLang = activeLangMap[key] || "en";
  let selectedVoice = document.getElementById("voiceSelector").value;
  if (currentLang === "hi" && !selectedVoice.startsWith("hi-IN")) {
    selectedVoice = "hi-IN-SwaraNeural";
  }

  const shortName = currentLang === "hi" && !document.getElementById("voiceSelector").value.startsWith("hi-IN")
    ? "Swara (Hindi)"
    : getSelectedVoiceShortName();
  const speed = parseFloat(document.getElementById("speedSelector").value) || 0.92;

  setButtonPlayingState(btnEl, `⏳ Loading ${shortName}...`);

  const preFetchedUrls = {};
  function preloadChunk(idx) {
    if (idx < wordChunks.length && !preFetchedUrls[idx]) {
      const rawText = wordChunks[idx].map(s => s.textContent).join(" ");
      const speechText = formatChunkForNaturalSpeech(rawText);
      preFetchedUrls[idx] = fetchNeuralAudioBlob(selectedVoice, speechText, session);
    }
  }

  preloadChunk(0);

  async function playChunkIndex(cIdx) {
    if (session !== playSessionId) return;
    if (cIdx >= wordChunks.length) {
      stopAllAudio();
      return;
    }

    try {
      const blobUrl = await preFetchedUrls[cIdx];
      if (session !== playSessionId || !blobUrl) return;

      preloadChunk(cIdx + 1);

      const groupSpans = wordChunks[cIdx];
      const audio = new Audio(blobUrl);
      audio.playbackRate = speed;
      activeAudioObj = audio;

      audio.onplay = () => {
        if (session !== playSessionId) return;
        audio.playbackRate = speed;
        setButtonPlayingState(btnEl, `⏹ Stop ${shortName}`);
      };

      // Sync word-by-word highlight with audio progress
      audio.ontimeupdate = () => {
        if (!audio.duration || session !== playSessionId) return;
        const progress = Math.min(0.99, Math.max(0, audio.currentTime / audio.duration));
        const activeWordInGroup = Math.floor(progress * groupSpans.length);

        clearAllWordHighlights();
        const targetSpan = groupSpans[activeWordInGroup];
        if (targetSpan) {
          targetSpan.classList.add("word-active");
          targetSpan.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      };

      audio.onended = () => {
        URL.revokeObjectURL(blobUrl);
        playChunkIndex(cIdx + 1);
      };

      audio.onerror = () => {
        URL.revokeObjectURL(blobUrl);
        stopAllAudio();
      };

      await audio.play();
    } catch (err) {
      if (session !== playSessionId) return;
      stopAllAudio();
      Swal.fire({
        icon: "warning",
        title: `${shortName} Server Waking Up`,
        text: "Microsoft TTS server abhi respond nahi kar raha. Aap 'Default Voice' se turant sun sakte hain ya 5 second baad dobara try karein.",
        confirmButtonText: "Play Default Voice Now",
        showCancelButton: true
      }).then(res => {
        if (res.isConfirmed) playDefaultBrowserVoice(key, btnEl);
      });
    }
  }

  playChunkIndex(0);
}

// MODE 2: Standard Default Browser Voice + Live Word Highlighting
function playDefaultBrowserVoice(key, btnEl) {
  const fullKey = `default_${key}`;
  if (activePlayKey === fullKey) {
    stopAllAudio();
    return;
  }

  if (!("speechSynthesis" in window)) {
    Swal.fire("Not Supported", "Browser TTS is not supported here.", "warning");
    return;
  }

  stopAllAudio();
  activePlayKey = fullKey;
  const session = playSessionId;
  setButtonPlayingState(btnEl, "⏹ Stop Default");

  const containerEl = getTargetContainerEl(key);
  const wordSpans = wrapWordsForHighlighting(containerEl);
  const wordChunks = buildWordChunks(wordSpans, 25);
  const speed = parseFloat(document.getElementById("speedSelector").value) || 0.95;

  let cIdx = 0;
  function speakNextChunk() {
    if (session !== playSessionId) return;
    if (cIdx >= wordChunks.length) {
      stopAllAudio();
      return;
    }

    const groupSpans = wordChunks[cIdx++];
    const chunkText = groupSpans.map(s => s.textContent).join(" ");
    const utter = new SpeechSynthesisUtterance(chunkText);
    const hasHindi = /[\u0900-\u097F]/.test(chunkText);
    utter.lang = hasHindi ? "hi-IN" : "en-IN";
    utter.rate = speed;

    // Highlight words as browser speaks
    utter.onboundary = event => {
      if (session !== playSessionId) return;
      const approxRatio = Math.min(0.99, event.charIndex / Math.max(1, chunkText.length));
      const wIdx = Math.floor(approxRatio * groupSpans.length);
      clearAllWordHighlights();
      if (groupSpans[wIdx]) groupSpans[wIdx].classList.add("word-active");
    };

    utter.onend = () => speakNextChunk();
    utter.onerror = () => {
      if (session === playSessionId) stopAllAudio();
    };
    window.speechSynthesis.speak(utter);
  }

  speakNextChunk();
}

// MODE 3: My Voice Recording & Playback (Saved in GitHub voices_data.json)
let mediaRecorder = null;
let recordedChunks = [];
let currentlyRecordingKey = null;

async function toggleRecordMyVoice(key, recBtnEl) {
  if (mediaRecorder && mediaRecorder.state === "recording") {
    if (currentlyRecordingKey === key) {
      mediaRecorder.stop();
      return;
    } else {
      Swal.fire("Recording Active", "Pehle chal rahi recording ko Stop karein.", "warning");
      return;
    }
  }

  stopAllAudio();

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordedChunks = [];
    const options = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 24000 }
      : { audioBitsPerSecond: 24000 };

    mediaRecorder = new MediaRecorder(stream, options);
    currentlyRecordingKey = key;

    mediaRecorder.ondataavailable = e => {
      if (e.data.size > 0) recordedChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: "audio/webm" });
      const reader = new FileReader();
      reader.readAsDataURL(blob);
      reader.onloadend = () => {
        myRecordedVoices[key] = reader.result;
        hasUnsavedVoices = true;
        localStorage.setItem("tech_backup_voices", JSON.stringify(myRecordedVoices));

        const badge = document.getElementById("syncStatusBadge");
        badge.textContent = "🎤 New Voice Recorded (Click Save All to GitHub)";
        badge.className = "badge bg-warning text-dark";

        if (key.startsWith("q_")) {
          const idx = parseInt(key.replace("q_", ""), 10);
          renderAccordion(idx);
        } else if (key.startsWith("issue_")) {
          showIssue(key.replace("issue_", ""));
        }
      };

      stream.getTracks().forEach(t => t.stop());
      currentlyRecordingKey = null;
    };

    mediaRecorder.start();
    recBtnEl.className = "btn btn-sm btn-danger fw-bold";
    recBtnEl.innerHTML = "⏹️ Stop Recording";
  } catch (err) {
    Swal.fire("Mic Permission Needed", "Recording ke liye browser me Microphone allow karein.", "error");
  }
}

function playMyVoice(key, btnEl) {
  const fullKey = `myvoice_${key}`;
  if (activePlayKey === fullKey) {
    stopAllAudio();
    return;
  }

  const base64Audio = myRecordedVoices[key];
  if (!base64Audio) return;

  stopAllAudio();
  activePlayKey = fullKey;
  setButtonPlayingState(btnEl, "⏹ Stop My Voice");

  const containerEl = getTargetContainerEl(key);
  const wordSpans = wrapWordsForHighlighting(containerEl);

  const audio = new Audio(base64Audio);
  activeAudioObj = audio;

  audio.ontimeupdate = () => {
    if (!audio.duration || wordSpans.length === 0) return;
    const progress = Math.min(0.99, audio.currentTime / audio.duration);
    const wIdx = Math.floor(progress * wordSpans.length);
    clearAllWordHighlights();
    if (wordSpans[wIdx]) wordSpans[wIdx].classList.add("word-active");
  };

  audio.onended = () => stopAllAudio();
  audio.onerror = () => stopAllAudio();
  audio.play();
}

function uploadMyVoice(key, inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;

  if (!file.type.startsWith("audio/")) {
    Swal.fire("Invalid File", "Kripya ek valid audio file (MP3, WAV, WEBM, OGG, M4A) select karein.", "error");
    inputEl.value = "";
    return;
  }

  stopAllAudio();
  const reader = new FileReader();
  reader.onload = () => {
    myRecordedVoices[key] = reader.result;
    hasUnsavedVoices = true;
    localStorage.setItem("tech_backup_voices", JSON.stringify(myRecordedVoices));

    const badge = document.getElementById("syncStatusBadge");
    badge.textContent = "📁 Audio Uploaded (Click Save All to GitHub)";
    badge.className = "badge bg-warning text-dark";

    if (key.startsWith("q_")) {
      const idx = parseInt(key.replace("q_", ""), 10);
      renderAccordion(idx);
    } else if (key.startsWith("issue_")) {
      showIssue(key.replace("issue_", ""));
    }
    inputEl.value = "";
  };
  reader.readAsDataURL(file);
}

function deleteMyVoice(key) {
  delete myRecordedVoices[key];
  hasUnsavedVoices = true;
  localStorage.setItem("tech_backup_voices", JSON.stringify(myRecordedVoices));
  if (key.startsWith("q_")) {
    const idx = parseInt(key.replace("q_", ""), 10);
    renderAccordion(idx);
  } else if (key.startsWith("issue_")) {
    showIssue(key.replace("issue_", ""));
  }
}

function buildAudioAndLangControlsHTML(key, qIndex = null, isIssue = false) {
  const hasMyVoice = !!myRecordedVoices[key];
  const shortName = getSelectedVoiceShortName();
  const btnType = isIssue ? "Issue" : "Answer";
  const neuralLabel = `🎙️ ${shortName} (${btnType})`;
  const currentLang = activeLangMap[key] || "en";

  const switchFn = isIssue
    ? `switchIssueLanguage('${key.replace("issue_", "")}',`
    : `switchCardLanguage(${qIndex},`;

  return `
    <div class="audio-bar">
      <!-- Language Switcher (Default English / Full Hindi) -->
      <div class="btn-group btn-group-sm me-1" role="group">
        <button type="button" class="btn ${currentLang === 'en' ? 'btn-dark' : 'btn-outline-dark'} fw-semibold"
          onclick="${switchFn} 'en')">
          🇬🇧 English
        </button>
        <button type="button" class="btn ${currentLang === 'hi' ? 'btn-warning text-dark' : 'btn-outline-warning text-dark'} fw-semibold"
          onclick="${switchFn} 'hi')">
          🇮🇳 हिंदी
        </button>
      </div>

      <!-- 1. Genuine Microsoft Neural Voice -->
      <button type="button" class="btn btn-sm btn-primary fw-semibold audio-ctrl-btn neural-main-btn"
        data-btn-type="${btnType}"
        data-orig-class="btn btn-sm btn-primary fw-semibold audio-ctrl-btn neural-main-btn"
        data-orig-label="${neuralLabel}"
        onclick="playNaturalVoice('${key}', this)">
        ${neuralLabel}
      </button>

      <!-- 2. Standard Default Browser Voice -->
      <button type="button" class="btn btn-sm btn-outline-secondary fw-semibold audio-ctrl-btn"
        data-orig-class="btn btn-sm btn-outline-secondary fw-semibold audio-ctrl-btn"
        data-orig-label="🤖 Default Voice"
        onclick="playDefaultBrowserVoice('${key}', this)">
        🤖 Default Voice
      </button>

      <!-- 3. My Recorded Voice -->
      ${hasMyVoice ? `
        <button type="button" class="btn btn-sm btn-success fw-semibold audio-ctrl-btn"
          data-orig-class="btn btn-sm btn-success fw-semibold audio-ctrl-btn"
          data-orig-label="▶️ My Voice"
          onclick="playMyVoice('${key}', this)">
          ▶️ My Voice
        </button>
      ` : ''}

      <button type="button" class="btn btn-sm btn-outline-danger fw-semibold"
        onclick="toggleRecordMyVoice('${key}', this)">
        🔴 ${hasMyVoice ? 'Re-Record' : 'Record My Voice'}
      </button>

      <label class="btn btn-sm btn-outline-info text-dark fw-semibold mb-0" title="Pehle se recorded sound file upload karein">
        📁 ${hasMyVoice ? 'Replace Sound' : 'Upload Sound'}
        <input type="file" accept="audio/*" class="d-none" onchange="uploadMyVoice('${key}', this)">
      </label>

      ${hasMyVoice ? `
        <button type="button" class="btn btn-sm btn-outline-dark" title="Delete My Voice"
          onclick="deleteMyVoice('${key}')">🗑️</button>
      ` : ''}
    </div>
  `;
}

// ============================================================
// 7. UNDERLINE, THICK UNDERLINE & CIRCLE MARKUP ENGINE
// ============================================================
let savedRange = null;
let savedTargetEl = null;

document.addEventListener("mouseup", () => {
  const sel = window.getSelection();
  const toolbar = document.getElementById("selectionToolbar");
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
    toolbar.classList.add("d-none");
    return;
  }
  const range = sel.getRangeAt(0);
  const container = range.commonAncestorContainer.nodeType === 1
    ? range.commonAncestorContainer
    : range.commonAncestorContainer.parentElement;

  const editableBox = container ? container.closest("[contenteditable='true']") : null;
  if (!editableBox) {
    toolbar.classList.add("d-none");
    return;
  }

  savedRange = range.cloneRange();
  savedTargetEl = editableBox;

  const rect = range.getBoundingClientRect();
  toolbar.classList.remove("d-none");
  toolbar.style.left = Math.max(10, rect.left) + "px";
  toolbar.style.top = Math.max(10, rect.top - 48) + "px";
});

function applySelectionMark(markClass) {
  if (!savedRange || !savedTargetEl) return;

  if (markClass === "remove") {
    const fragment = savedRange.extractContents();
    savedRange.insertNode(document.createTextNode(fragment.textContent));
  } else {
    const span = document.createElement("span");
    span.className = `rev-mark ${markClass}`;
    try {
      savedRange.surroundContents(span);
    } catch (e) {
      const frag = savedRange.extractContents();
      span.appendChild(frag);
      savedRange.insertNode(span);
    }
  }

  window.getSelection().removeAllRanges();
  document.getElementById("selectionToolbar").classList.add("d-none");

  const badge = document.getElementById("syncStatusBadge");
  badge.textContent = "Unsaved Edits (Click Save All to GitHub)";
  badge.className = "badge bg-warning text-dark";
}

function toggleReadStatus(idx) {
  const qId = appData.questions[idx].id;
  const pos = appData.readIds.indexOf(qId);
  if (pos === -1) appData.readIds.push(qId);
  else appData.readIds.splice(pos, 1);

  renderAccordion(idx);
  const badge = document.getElementById("syncStatusBadge");
  badge.textContent = "Unsaved Edits (Click Save All to GitHub)";
  badge.className = "badge bg-warning text-dark";
}

// ============================================================
// 8. ADD NEW Q&A & RENDER ACCORDION / MODALS
// ============================================================
async function addNewQuestionModal() {
  const { value: formValues } = await Swal.fire({
    title: "Add New Interview Q&A",
    html:
      '<input id="swal-q" class="swal2-input" placeholder="Question in English...">' +
      '<textarea id="swal-a" class="swal2-textarea" placeholder="Full Answer in English..."></textarea>',
    focusConfirm: false,
    showCancelButton: true,
    confirmButtonText: "Add & Translate to Hindi",
    preConfirm: () => ({
      question: document.getElementById("swal-q").value.trim(),
      answer: document.getElementById("swal-a").value.trim().replace(/\n/g, "<br>")
    })
  });

  if (formValues && formValues.question && formValues.answer) {
    Swal.fire({
      title: "Translating to Hindi...",
      allowOutsideClick: false,
      showConfirmButton: false,
      didOpen: () => Swal.showLoading()
    });
    const qHi = await translateHtmlToHindiPreservingTags(formValues.question);
    const ansHi = await translateHtmlToHindiPreservingTags(formValues.answer);
    Swal.close();

    appData.questions.push({
      id: "q_" + Date.now(),
      question: formValues.question,
      questionHi: qHi,
      answer: formValues.answer,
      answerHi: ansHi
    });
    renderAccordion();
    saveToGitHubCloud();
  }
}

function renderAccordion(openIndex = null) {
  const acc = document.getElementById("interviewAccordion");
  acc.innerHTML = "";

  appData.questions.forEach((item, index) => {
    const qKey = item.id || `q_${index}`;
    const isRead = appData.readIds.includes(qKey);
    const hasMyVoice = !!myRecordedVoices[qKey];
    const lang = activeLangMap[qKey] || "en";
    const isOpen = openIndex === index;

    const displayedQuestion = lang === "hi" && item.questionHi ? item.questionHi : item.question;
    const displayedAnswer = lang === "hi" && item.answerHi ? item.answerHi : item.answer;

    acc.insertAdjacentHTML("beforeend", `
      <div class="accordion-item ${isRead ? 'is-read' : ''}" id="item-${index}">
        <h2 class="accordion-header">
          <button class="accordion-button ${isOpen ? '' : 'collapsed'}" type="button" data-bs-toggle="collapse" data-bs-target="#a${index + 1}">
            <span>${displayedQuestion}</span>
            ${hasMyVoice ? '<span class="badge bg-primary ms-2">🎤 My Voice</span>' : ''}
            ${isRead ? '<span class="badge bg-success ms-2">✓ Read</span>' : ''}
          </button>
        </h2>
        <div id="a${index + 1}" class="accordion-collapse collapse ${isOpen ? 'show' : ''}" data-bs-parent="#interviewAccordion">
          <div class="accordion-body">
            <div class="d-flex flex-wrap justify-content-between align-items-center mb-2">
              <div class="flex-grow-1">
                ${buildAudioAndLangControlsHTML(qKey, index, false)}
              </div>
              <button type="button" class="btn btn-sm ${isRead ? 'btn-success' : 'btn-outline-success'} fw-semibold mb-2 ms-2"
                onclick="toggleReadStatus(${index})">
                ${isRead ? '✓ Read' : 'Mark Read'}
              </button>
            </div>

            <div id="ans-wrap-${index}" data-q-index="${index}" contenteditable="true" class="p-2 rounded border border-light">
              ${displayedAnswer}
            </div>
          </div>
        </div>
      </div>
    `);
  });
}

function showIssue(issueKey) {
  const issue = appData.issues[issueKey];
  if (!issue) return;

  currentModalIssueKey = issueKey;
  const fullKey = `issue_${issueKey}`;
  const lang = activeLangMap[fullKey] || "en";

  document.getElementById("issueTitle").innerHTML = lang === "hi" && issue.titleHi ? issue.titleHi : issue.title;
  document.getElementById("issueAudioBar").innerHTML = buildAudioAndLangControlsHTML(fullKey, null, true);

  const contentEl = document.getElementById("issueContent");
  contentEl.innerHTML = lang === "hi" && issue.contentHi ? issue.contentHi : issue.content;

  bootstrap.Modal.getOrCreateInstance(document.getElementById("issueModal")).show();
}

function liveSearchAccordion() {
  const q = document.getElementById("accordionSearch").value.trim().toLowerCase();
  document.querySelectorAll("#interviewAccordion .accordion-item").forEach((item, idx) => {
    const qObj = appData.questions[idx];
    const searchPool = `${qObj.question} ${qObj.questionHi || ""} ${qObj.answer} ${qObj.answerHi || ""}`.toLowerCase();
    item.style.display = searchPool.includes(q) ? "block" : "none";
  });
}

document.addEventListener("DOMContentLoaded", () => {
  wakeUpRenderServer();
  loadDataFromGitHub();

  const issueModalEl = document.getElementById("issueModal");
  if (issueModalEl) {
    issueModalEl.addEventListener("hidden.bs.modal", () => {
      stopAllAudio();
      currentModalIssueKey = null;
    });
  }
});
