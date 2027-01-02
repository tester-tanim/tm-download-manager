// The download to try, and links straight to the newest installers.

const box = document.querySelector(".try");
const bars = [...box.querySelectorAll(".parts i")];
const button = box.querySelector("button");
const state = box.querySelector(".state");
// Each part has its own pace, as real connections do.
const pace = [1.5, 1.05, 1.3, 0.8, 1.15, 0.95, 0.72, 1.22];
const done = [0.3, 0.16, 0.24, 0.1, 0.2, 0.14, 0.06, 0.22];
let running = false;
let before = 0;

function draw() {
  const share = done.reduce((a, b) => a + b, 0) / done.length;
  bars.forEach((bar, i) => (bar.style.transform = `scaleX(${done[i]})`));
  const percent = Math.floor(share * 100);
  const word = share >= 1 ? "Completed" : running ? "Downloading" : "Paused";
  state.textContent = `${word}, ${percent}%`;
  button.textContent = share >= 1 ? "Start again" : running ? "Pause" : "Resume";
  box.classList.toggle("paused", !running && share < 1);
  return share;
}

function step(now) {
  if (!running) return;
  const seconds = Math.min(0.1, (now - before) / 1000);
  before = now;
  done.forEach((d, i) => (done[i] = Math.min(1, d + pace[i] * seconds * 0.06)));
  if (draw() >= 1) {
    running = false;
    draw();
  } else requestAnimationFrame(step);
}

function run(on) {
  running = on;
  before = performance.now();
  draw();
  if (on) requestAnimationFrame(step);
}

button.addEventListener("click", () => {
  if (done.every((d) => d >= 1)) done.fill(0);
  run(!running);
});
run(!matchMedia("(prefers-reduced-motion: reduce)").matches);

// Without an answer, the buttons keep leading to the releases page.
const linux = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
const main = document.querySelector("[data-main]");
const other = document.querySelector("[data-other]");
if (linux) {
  main.textContent = "Download for Linux (.deb)";
  other.textContent = "Windows version";
}
fetch("https://api.github.com/repos/tester-tanim/tm-download-manager/releases/latest")
  .then((answer) => (answer.ok ? answer.json() : Promise.reject(answer.status)))
  .then(({ tag_name, assets }) => {
    const file = (end) => assets.find((a) => a.name.endsWith(end));
    const [first, second] = linux ? [file(".deb"), file("-setup.exe")] : [file("-setup.exe"), file(".deb")];
    if (first) {
      main.href = first.browser_download_url;
      document.querySelector("[data-version]").textContent =
        `Version ${tag_name.replace(/^v/, "")}, ${Math.round(first.size / 1048576)} MB.`;
    }
    if (second && linux) other.href = second.browser_download_url;
  })
  .catch(() => {});
