/* MindScore AI frontend. Vanilla JS, talks to the existing FastAPI backend. */
"use strict";

/* ---------- Configuration (change the backend URL here only) ---------- */
const API_BASE_URL = "https://mental-health-score-3lhe.onrender.com";
const PREDICT_ENDPOINT = `${API_BASE_URL}/predict`;
const REQUEST_TIMEOUT_MS = 20000;
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * 86; // matches r=86 in the SVG

/* Field rules mirror the Pydantic model in main.py */
const FIELDS = [
  { name: "Age", type: "int", min: 10, max: 100, label: "Age" },
  { name: "Gender", type: "choice", label: "Gender" },
  { name: "Country", type: "choice", label: "Country" },
  { name: "Academic_Level", type: "choice", label: "Academic level" },
  { name: "Most_Used_Platform", type: "choice", label: "Most used platform" },
  { name: "Purpose_Of_Use", type: "choice", label: "Purpose of use" },
  { name: "Avg_Daily_Usage_Hours", type: "float", min: 0, max: 24, label: "Average daily usage" },
  { name: "Daily_Unlocks", type: "int", min: 0, label: "Daily unlocks" },
  { name: "Study_Hours", type: "float", min: 0, max: 24, label: "Study hours" },
  { name: "Physical_Activity_Hours", type: "float", min: 0, max: 24, label: "Physical activity hours" },
  { name: "Sleep_Hours_Per_Night", type: "float", min: 0, max: 24, label: "Sleep hours" },
  { name: "Stress_Level", type: "choice", label: "Stress level" },
];

/* ---------- Element references ---------- */
const $ = (id) => document.getElementById(id);
const form = $("predictForm"), submitBtn = $("submitBtn"), formAlert = $("formAlert");
const resultsSection = $("results"), resultCard = $("resultCard");
const gaugeBar = $("gaugeBar"), scoreValue = $("scoreValue"), scoreText = $("scoreText");
let isSubmitting = false;

/* ---------- Validation ---------- */
function setError(name, message) {
  const field = $(name).closest(".field");
  field.classList.toggle("invalid", Boolean(message));
  field.querySelector(".error").textContent = message || "";
}

/** Validates one field; returns an error string or "" when valid. */
function validateField(rule) {
  const raw = $(rule.name).value.trim();
  if (raw === "") return `${rule.label} is required.`;
  if (rule.type === "choice") return "";
  const num = Number(raw);
  if (!Number.isFinite(num)) return `${rule.label} must be a number.`;
  if (rule.type === "int" && !Number.isInteger(num)) return `${rule.label} must be a whole number.`;
  if (rule.min !== undefined && num < rule.min) return `${rule.label} must be at least ${rule.min}.`;
  if (rule.max !== undefined && num > rule.max) return `${rule.label} must be ${rule.max} or less.`;
  return "";
}

function validateForm() {
  let firstInvalid = null;
  FIELDS.forEach((rule) => {
    const message = validateField(rule);
    setError(rule.name, message);
    if (message && !firstInvalid) firstInvalid = $(rule.name);
  });
  if (firstInvalid) firstInvalid.focus();
  return !firstInvalid;
}

/** Builds the JSON body using the exact backend key names. */
function collectFormData() {
  const data = {};
  FIELDS.forEach((rule) => {
    const raw = $(rule.name).value.trim();
    data[rule.name] = rule.type === "choice" ? raw : Number(raw);
  });
  return data;
}

/* ---------- UI state helpers ---------- */
function setLoading(loading) {
  isSubmitting = loading;
  submitBtn.disabled = loading;
  submitBtn.classList.toggle("is-loading", loading);
  submitBtn.querySelector(".btn__label").textContent = loading ? "Analyzing…" : "Predict My Score";
}

function showAlert(message) {
  formAlert.textContent = message;
  formAlert.hidden = !message;
}

/** Turns a FastAPI 422 body into a readable message. */
function describeValidationError(body) {
  if (!body || !Array.isArray(body.detail)) return "The server rejected the input. Please check your answers.";
  const items = body.detail.map((d) => `${(d.loc || []).slice(-1)[0]}: ${d.msg}`);
  return `The server rejected some values (${items.join("; ")}).`;
}

/* ---------- API call ---------- */
async function requestPrediction(payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(PREDICT_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    let body = null;
    try { body = await response.json(); } catch (_) { /* non-JSON response */ }

    if (!response.ok) {
      if (response.status === 422) throw new Error(describeValidationError(body));
      throw new Error(`The prediction service returned an error (HTTP ${response.status}). Please try again.`);
    }
    const score = body && body.predicted_mental_health_score;
    if (typeof score !== "number" || !Number.isFinite(score)) {
      throw new Error("The server replied, but the response did not include a prediction.");
    }
    return score;
  } catch (err) {
    if (err.name === "AbortError") throw new Error("The request took too long. Check that the backend is running and try again.");
    if (err instanceof TypeError) {
      throw new Error(`Could not reach the prediction service at ${API_BASE_URL}. Make sure the FastAPI server is running and that CORS is enabled.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Results ---------- */
function animateNumber(target, duration = 1400) {
  const start = performance.now();
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) { scoreValue.textContent = target.toFixed(2); return; }
  function frame(now) {
    const t = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    scoreValue.textContent = (target * eased).toFixed(2);
    if (t < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function showResult(score) {
  resultsSection.hidden = false;
  scoreText.textContent = score.toFixed(2);
  // Ring fill is a display aid only (0-100 visual scale, clamped)
  gaugeBar.style.strokeDashoffset = GAUGE_CIRCUMFERENCE;
  void gaugeBar.getBoundingClientRect(); // restart the CSS transition
  const fraction = Math.min(Math.max(score, 0), 100) / 100;
  gaugeBar.style.strokeDashoffset = GAUGE_CIRCUMFERENCE * (1 - fraction);
  animateNumber(score);
  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
  resultCard.focus({ preventScroll: true });
}

function hideResult() { resultsSection.hidden = true; }

/* ---------- Event handlers ---------- */
async function handleSubmit(event) {
  event.preventDefault();
  if (isSubmitting) return;
  showAlert("");
  if (!validateForm()) return;

  setLoading(true);
  try {
    const score = await requestPrediction(collectFormData());
    showResult(score);
  } catch (err) {
    showAlert(err.message);
  } finally {
    setLoading(false);
  }
}

function goToForm() { $("predict").scrollIntoView({ behavior: "smooth" }); }

function resetForm() {
  form.reset();
  FIELDS.forEach((r) => setError(r.name, ""));
  showAlert("");
}

form.addEventListener("submit", handleSubmit);
form.addEventListener("reset", () => setTimeout(() => { FIELDS.forEach((r) => setError(r.name, "")); showAlert(""); }, 0));
// Clear a field's error as soon as the user fixes it
FIELDS.forEach((rule) => {
  const el = $(rule.name);
  el.addEventListener(rule.type === "choice" ? "change" : "input", () => {
    if (el.closest(".field").classList.contains("invalid")) setError(rule.name, validateField(rule));
  });
});
$("againBtn").addEventListener("click", () => { resetForm(); hideResult(); goToForm(); });
$("backBtn").addEventListener("click", () => { goToForm(); });

/* Mobile navigation */
const navToggle = $("navToggle"), navLinks = $("navLinks");
navToggle.addEventListener("click", () => {
  const open = navLinks.classList.toggle("open");
  navToggle.setAttribute("aria-expanded", String(open));
});
navLinks.addEventListener("click", (e) => {
  if (e.target.tagName === "A") { navLinks.classList.remove("open"); navToggle.setAttribute("aria-expanded", "false"); }
});

$("year").textContent = new Date().getFullYear();
