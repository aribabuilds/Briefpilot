import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

import { test as base, expect, type Locator, type Page, type Response } from "@playwright/test";

// Automated recording of the reviewer flow (docs/demo/review-mode/RECORDING.md).
// It drives the real app: real backend, real AI run, no mocked routes. The
// captions and the cursor dot are injected into the page by this script only;
// no app code knows about them.

export interface DemoOptions {
  recordVideo: { size: { width: number; height: number } };
}

const test = base.extend<DemoOptions>({
  recordVideo: [{ size: { width: 1920, height: 1080 } }, { option: true }],
});

const API_URL = (process.env.API_URL ?? "http://localhost:8000").replace(/\/$/, "");
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const LETTER = path.join(REPO_ROOT, "docs", "demo", "mock-letter-finanzamt.pdf");
const OUT_DIR = path.join(REPO_ROOT, "docs", "demo", "review-mode");
const OUT_WEBM = path.join(OUT_DIR, "reviewer-demo.webm");
const OUT_MP4 = path.join(OUT_DIR, "reviewer-demo.mp4");
const NOTE = "Deadline is before letter date. Asked sender to confirm.";

// --- overlay: captions and a visible cursor, injected by this script --------

function installOverlay() {
  const install = () => {
    if (document.getElementById("__demo-caption")) return;
    const style = document.createElement("style");
    style.textContent = `
      #__demo-caption {
        position: fixed; left: 0; right: 0; bottom: 40px; margin: 0 auto;
        width: fit-content; max-width: 1400px; box-sizing: border-box; padding: 18px 32px; border-radius: 14px;
        background: rgba(17, 17, 17, 0.86); color: #fff;
        font: 500 30px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
        text-align: center; z-index: 2147483647; pointer-events: none;
        opacity: 0; transition: opacity 400ms ease;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
        overflow: hidden;
      }
      #__demo-caption.on { opacity: 1; }
      #__demo-cursor {
        position: fixed; left: 0; top: 0; width: 26px; height: 26px;
        margin: -13px 0 0 -13px; border-radius: 50%;
        background: rgba(37, 99, 235, 0.35); border: 3px solid #2563eb;
        box-shadow: 0 0 0 4px rgba(255, 255, 255, 0.7);
        z-index: 2147483647; pointer-events: none;
        transition: transform 120ms ease;
      }
      #__demo-cursor.down { transform: scale(0.7); background: rgba(37, 99, 235, 0.7); }
    `;
    document.head.appendChild(style);
    const caption = document.createElement("div");
    caption.id = "__demo-caption";
    const cursor = document.createElement("div");
    cursor.id = "__demo-cursor";
    document.body.append(caption, cursor);
    let x = -100;
    let y = -100;
    const place = () => {
      cursor.style.left = `${x}px`;
      cursor.style.top = `${y}px`;
    };
    place();
    window.addEventListener("mousemove", (e) => {
      x = e.clientX;
      y = e.clientY;
      place();
    });
    window.addEventListener("mousedown", () => cursor.classList.add("down"));
    window.addEventListener("mouseup", () => cursor.classList.remove("down"));
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", install);
  } else {
    install();
  }
}

async function caption(page: Page, text: string) {
  await page.evaluate(async (next) => {
    const el = document.getElementById("__demo-caption");
    if (!el) throw new Error("Demo overlay is missing.");
    if (el.classList.contains("on")) {
      el.classList.remove("on");
      await new Promise((r) => setTimeout(r, 400));
    }
    el.textContent = next;
    el.classList.add("on");
  }, text);
  await page.waitForTimeout(400);
}

async function hideCaption(page: Page) {
  await page.evaluate(() => document.getElementById("__demo-caption")?.classList.remove("on"));
  await page.waitForTimeout(400);
}

const hold = (page: Page, seconds: number) => page.waitForTimeout(seconds * 1000);

// Reading time for a caption: about 15 characters a second, at least `min`.
const readFor = (text: string, min: number) => Math.max(min, text.length / 15);

let cursorAt = { x: 960, y: 540 };

// Moves the visible cursor smoothly onto the element, pauses, then clicks.
async function demoClick(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("Element to click is not visible.");
  const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const distance = Math.hypot(to.x - cursorAt.x, to.y - cursorAt.y);
  await page.mouse.move(to.x, to.y, { steps: Math.max(15, Math.round(distance / 18)) });
  cursorAt = to;
  await page.waitForTimeout(350);
  await target.click();
  await page.waitForTimeout(250);
}

async function smoothScrollTo(page: Page, target: Locator) {
  await target.evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "start" }));
  await page.waitForTimeout(1400);
}

// --- locators for the real UI -------------------------------------------------

const fieldRow = (page: Page, label: string) =>
  page.getByRole("button", { name: new RegExp(`^${label}\\b`) });
const chip = (row: Locator, status: string) => row.getByText(status, { exact: true });
const reviewPanel = (page: Page) => page.getByRole("complementary", { name: "Review this value" });
const reviewBar = (page: Page) => page.getByRole("status").filter({ hasText: "values found" });

// --- setup helpers (not recorded) --------------------------------------------

async function uploadLetter(page: Page): Promise<string> {
  if (!existsSync(LETTER)) throw new Error(`Mock letter not found at ${LETTER}.`);
  await page.goto("/");
  await page.getByLabel("Choose a PDF or photo of your letter").setInputFiles(LETTER);
  await page.getByRole("button", { name: "Analyze letter" }).click();
  await page.waitForURL(/\/result\/[^/]+$/, { timeout: 30_000 });
  try {
    await expect(reviewBar(page)).toBeVisible({ timeout: 120_000 });
  } catch {
    const shown = (await page.locator("main").innerText()).slice(0, 400);
    throw new Error(
      `The result page never showed the review bar. Is the AI key set and the backend running?\nPage says: ${shown}`,
    );
  }
  return page.url();
}

function jobIdFrom(resultUrl: string): string {
  const match = new URL(resultUrl).pathname.match(/\/result\/([^/]+)$/);
  if (!match) throw new Error(`RESULT_URL does not look like a result page: ${resultUrl}`);
  return match[1];
}

// --- the recording ---------------------------------------------------------------

test("record the reviewer demo", async ({ browser, baseURL, recordVideo }) => {
  // 1. Setup, without video.
  const setup = await browser.newContext({ baseURL });
  const setupPage = await setup.newPage();
  let resultUrl = process.env.RESULT_URL;
  if (resultUrl) {
    console.log(`Using RESULT_URL ${resultUrl} (no upload).`);
  } else {
    console.log("Uploading docs/demo/mock-letter-finanzamt.pdf (not recorded)...");
    resultUrl = await uploadLetter(setupPage);
    console.log(`Result page: ${resultUrl}`);
  }

  const jobId = jobIdFrom(resultUrl);
  const jobResponse = await setupPage.request.get(`${API_URL}/api/v1/jobs/${jobId}`);
  if (!jobResponse.ok()) {
    throw new Error(
      `The backend has no job ${jobId} (HTTP ${jobResponse.status()}). Upload the letter again; results live in memory and are lost when the backend restarts.`,
    );
  }
  const job = await jobResponse.json();
  if (job.review_decisions?.length) {
    throw new Error(
      `This result already has ${job.review_decisions.length} review decision(s). Upload the letter fresh (or unset RESULT_URL) so the demo starts from an unreviewed result.`,
    );
  }

  // 2. Starting state, checked before anything is recorded.
  await setupPage.goto(resultUrl);
  const problems: string[] = [];
  const expectChip = async (label: string, status: string) => {
    try {
      await expect(chip(fieldRow(setupPage, label), status)).toBeVisible({ timeout: 30_000 });
    } catch {
      const actual = await fieldRow(setupPage, label)
        .locator("[data-status]")
        .innerText()
        .catch(() => "missing");
      problems.push(`${label} should be ${status}, but is ${actual}.`);
    }
  };
  await expectChip("Deadline", "Flagged");
  await expectChip("Amount", "Unverified");
  await expectChip("Required actions", "Unverified");
  const barText = await reviewBar(setupPage)
    .innerText()
    .catch(() => "missing");
  if (!barText.includes("3 need a person")) {
    problems.push(`The review bar should say 3 need a person, but says: "${barText}".`);
  }
  if (problems.length) {
    throw new Error(
      `The result does not start in the state the demo shows:\n- ${problems.join("\n- ")}`,
    );
  }
  await setup.close();

  // 3. The recorded part, in its own context with video.
  const videoDir = test.info().outputPath("video");
  const recording = await browser.newContext({
    baseURL,
    viewport: recordVideo.size,
    deviceScaleFactor: 1,
    recordVideo: { dir: videoDir, size: recordVideo.size },
  });
  await recording.addInitScript(installOverlay);
  const page = await recording.newPage();

  // Every API response must come from a real server, not a mocked route.
  const apiResponses: Response[] = [];
  page.on("response", (response) => {
    if (response.url().startsWith(API_URL)) apiResponses.push(response);
  });

  const started = Date.now();
  await page.goto(resultUrl);
  await expect(reviewBar(page)).toContainText("3 need a person");
  await expect(page.getByAltText("Page 1 of your letter")).toBeVisible();
  await page.mouse.move(cursorAt.x, cursorAt.y);
  await hold(page, 0.8);

  // a. Opening.
  const opening =
    "BriefPilot reading a fictional tax office letter. 6 values found, 3 traced to the scan, 3 need a person.";
  await caption(page, opening);
  await hold(page, readFor(opening, 4));

  // b. Letter date: the highlight on the scan.
  const scan = page.getByRole("heading", { name: "Original scan" }).locator("..");
  await demoClick(page, fieldRow(page, "Letter date"));
  const traceText =
    "To check a value, the reviewer clicks it and sees the exact words it came from on the scan.";
  await caption(page, traceText);
  // The highlight has no role or label in the app, and app code is not to be
  // changed for the recording, so it is found by its pulse class inside the scan.
  await expect(scan.locator(".animate-pulse").first()).toBeVisible();
  await hold(page, readFor(traceText, 3));

  // c. Amount: unverified, then confirmed against the words on the scan.
  await demoClick(page, fieldRow(page, "Amount"));
  await expect(reviewPanel(page).getByText("Unverified", { exact: true })).toBeVisible();
  const amountText =
    "The amount is written in words, so the system can't point to it. It doesn't guess.";
  await caption(page, amountText);
  await hold(page, readFor(amountText, 3));
  const amountWords = "The reviewer reads 'zweihundertfünfzig Euro' on the scan. It matches.";
  await caption(page, amountWords);
  await hold(page, readFor(amountWords, 2.5));
  await demoClick(page, reviewPanel(page).getByRole("button", { name: "Matches the scan" }));
  await expect(reviewPanel(page).getByText("Confirmed by reviewer")).toBeVisible();
  await expect(reviewBar(page)).toContainText("2 still need a person");
  await hold(page, 2);

  // d. Deadline: flagged, so the reviewer asks the sender.
  await demoClick(page, fieldRow(page, "Deadline"));
  await expect(reviewPanel(page).getByText("Flagged", { exact: true })).toBeVisible();
  const deadlineText =
    "The deadline is before the letter date. That can't be right, and nobody can know the real date.";
  await caption(page, deadlineText);
  await hold(page, readFor(deadlineText, 3));
  await demoClick(
    page,
    reviewPanel(page).getByRole("button", { name: "Can't tell, ask the sender" }),
  );
  const noteBox = reviewPanel(page).getByLabel("What do you need the sender to confirm?");
  await demoClick(page, noteBox);
  await noteBox.pressSequentially(NOTE, { delay: 55 });
  await hold(page, 0.6);
  await demoClick(page, reviewPanel(page).getByRole("button", { name: "Save and ask the sender" }));
  await expect(reviewPanel(page).getByText("Waiting for sender")).toBeVisible();
  await expect(reviewBar(page)).toContainText("1 still needs a person");
  await caption(page, "The reviewer decides, not the AI.");
  await hold(page, 2.5);

  // e. Required actions: a paraphrase, compared with the letter.
  await demoClick(page, fieldRow(page, "Required actions"));
  await expect(reviewPanel(page).getByText("Unverified", { exact: true })).toBeVisible();
  const actionsText =
    "These are written in plain English, so they can't match word for word. The reviewer compares them with the letter.";
  await caption(page, actionsText);
  await hold(page, readFor(actionsText, 3));
  await demoClick(page, reviewPanel(page).getByRole("button", { name: "Matches the scan" }));
  await expect(reviewPanel(page).getByText("Confirmed by reviewer")).toBeVisible();
  await expect(reviewBar(page)).toContainText("Review complete.");
  await hold(page, 2);

  // f. Tasks: unlocked, but the deadline waits for the sender.
  await hideCaption(page);
  const whatToDo = page.getByRole("heading", { name: "What to do" });
  await smoothScrollTo(page, whatToDo);
  const tasksText =
    "Review complete. The tasks can be added, but the deadline waits for the sender. No made-up date.";
  await caption(page, tasksText);
  // The "What to do" section is the heading's parent; its list items are the tasks.
  const task = whatToDo.locator("..").getByRole("listitem").first();
  const addTasks = page.getByRole("button", { name: "Add to my tasks" });
  await expect(addTasks).toBeEnabled();
  await hold(page, readFor(tasksText, 3) - 2);
  await demoClick(page, addTasks);
  await expect(page.getByText("Added to your tasks.")).toBeVisible();
  await expect(task).toContainText("Waiting for sender");
  await hold(page, 3);

  // g. The review log.
  await hideCaption(page);
  const logToggle = page.getByText(/^Review log/).first();
  await smoothScrollTo(page, logToggle);
  await demoClick(page, logToggle);
  const logRows = page.getByTestId("review-log-row");
  await expect(logRows).toHaveCount(3);
  const logText =
    "Every decision is logged: what the system said, how sure it was, what the reviewer decided and why. Deleted with the document.";
  await caption(page, logText);
  await hold(page, readFor(logText, 5));
  await hideCaption(page);
  await hold(page, 0.8);

  const seconds = Math.round((Date.now() - started) / 1000);

  // No route was mocked: every API response came from a real server address.
  expect(apiResponses.length, "the page should have called the backend").toBeGreaterThan(0);
  for (const response of apiResponses) {
    const server = await response.serverAddr();
    expect(server, `response for ${response.url()} must come from the real backend`).not.toBeNull();
  }

  // 6. Save the video.
  const video = page.video();
  await recording.close();
  if (!video) throw new Error("No video was recorded.");
  mkdirSync(OUT_DIR, { recursive: true });
  copyFileSync(await video.path(), OUT_WEBM);
  console.log(`Recorded about ${seconds} s. Saved ${OUT_WEBM}`);
  if (seconds < 75 || seconds > 95) {
    console.log(`Note: ${seconds} s is outside the 75 to 95 s target.`);
  }

  const ffmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore", shell: false });
  if (ffmpeg.status === 0) {
    rmSync(OUT_MP4, { force: true });
    const convert = spawnSync(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        OUT_WEBM,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        OUT_MP4,
      ],
      { stdio: "inherit" },
    );
    if (convert.status !== 0) throw new Error("ffmpeg could not convert the video to MP4.");
    console.log(`Saved ${OUT_MP4}`);
  } else {
    console.log("ffmpeg is not on PATH, so only the WebM was saved.");
  }
});
