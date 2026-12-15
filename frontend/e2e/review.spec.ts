import { expect, test, type Page } from "@playwright/test";

// Reviewer demo (ADR-0012): "a reviewer confirms, corrects or escalates each
// uncertain value, every decision is logged, and nothing becomes a task until
// the uncertain values are handled." The backend is mocked by route
// interception like the other specs. The review mock behaves like the real
// endpoint where this test depends on it: it copies the original value and
// confidence from the extraction itself and returns the whole job.

const JOB_ID = "e2e-review-job";
// 1x1 transparent PNG: the scan itself does not matter here, only that the
// viewer renders without errors.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const span = (x: number) => ({
  page: 0,
  bboxes: [{ x, y: 0.1, width: 0.1, height: 0.02 }],
});

const EXTRACTION = {
  sender: {
    value: "Finanzamt Musterstadt",
    confidence: 0.95,
    source_span: span(0.1),
    validation_issues: [],
  },
  letter_date: { value: null, confidence: 0, source_span: null, validation_issues: [] },
  deadline: {
    value: "2026-12-10",
    confidence: 0.2,
    source_span: span(0.3),
    validation_issues: ["deadline_before_letter_date"],
  },
  amount: { value: "250.00", confidence: 0.4, source_span: null, validation_issues: [] },
  legal_references: { value: null, confidence: 0, source_span: null, validation_issues: [] },
  required_actions: {
    value: ["Pay the late filing surcharge"],
    confidence: 0.9,
    source_span: span(0.5),
    validation_issues: [],
  },
};

type Extraction = typeof EXTRACTION;
type Field = keyof Extraction;

// Same letter, but with a deadline traced to the scan and no validator issue.
const TRACED_DEADLINE: Extraction = {
  ...EXTRACTION,
  deadline: {
    value: "2026-12-10",
    confidence: 0.95,
    source_span: span(0.3),
    validation_issues: [],
  },
};

function makeJob(decisions: unknown[], extraction: Extraction = EXTRACTION) {
  return {
    id: JOB_ID,
    status: "done",
    filename: "mock-letter.pdf",
    created_at: "2026-12-15T12:00:00Z",
    error: null,
    review_decisions: decisions,
    result: {
      filename: "mock-letter.pdf",
      page_count: 1,
      word_count: 80,
      mean_confidence: 0.94,
      text: "Finanzamt Musterstadt",
      doc_type: "finanzamt",
      doc_type_confidence: 0.98,
      extraction,
      explanation: null,
    },
  };
}

async function mockBackend(page: Page, extraction: Extraction = EXTRACTION) {
  const decisions: Record<string, unknown>[] = [];
  const posted: Record<string, unknown>[] = [];

  await page.route("**/health", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: '{"status":"ok"}' }),
  );
  await page.route(`**/api/v1/jobs/${JOB_ID}/pages/0`, (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PNG }),
  );
  await page.route(`**/api/v1/jobs/${JOB_ID}/review`, async (route) => {
    const body = route.request().postDataJSON() as Record<string, string | null> & {
      field: Field;
    };
    posted.push(body);
    const original = extraction[body.field];
    const originalValue = original.value;
    decisions.push({
      id: `d${decisions.length + 1}`,
      created_at: new Date(Date.UTC(2026, 11, 15, 12, decisions.length)).toISOString(),
      field: body.field,
      action: body.action,
      original_value: originalValue,
      original_confidence: original.confidence,
      final_value:
        body.action === "confirmed"
          ? Array.isArray(originalValue)
            ? originalValue.join("; ")
            : originalValue
          : body.action === "corrected"
            ? body.final_value
            : null,
      note: body.note ?? null,
      undoes: body.undoes ?? null,
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(makeJob(decisions, extraction)),
    });
  });
  await page.route(`**/api/v1/jobs/${JOB_ID}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(makeJob(decisions, extraction)),
    }),
  );
  return { posted };
}

// The single checklist item in "What to do", and the due-date line inside it.
const task = (page: Page) => page.getByRole("listitem").filter({ hasText: "Pay the late filing" });

test("tasks stay locked until every uncertain value has a decision", async ({ page }) => {
  await mockBackend(page);
  await page.goto(`/result/${JOB_ID}`);

  const bar = page.getByTestId("review-bar");
  await expect(bar).toHaveText("4 values found. 2 traced to the scan. 2 need a person.");
  await expect(page.getByRole("button", { name: "Add to my tasks" })).toBeDisabled();
  await expect(page.getByText("2 values still need a person.")).toBeVisible();
  // The recording label is off unless NEXT_PUBLIC_DEMO_LABEL=1 was set at build.
  await expect(page.getByTestId("demo-label")).toHaveCount(0);

  await expect(page.locator('[data-field="sender"] [data-status]')).toHaveText("Traced");
  await expect(page.locator('[data-field="amount"] [data-status]')).toHaveText("Unverified");
  await expect(page.locator('[data-field="deadline"] [data-status]')).toHaveText("Flagged");

  // A flagged deadline with no decision is never shown as a due date.
  await expect(task(page)).toContainText("Due date needs a person");
  await expect(task(page)).not.toContainText("Urgent");
  await expect(task(page)).not.toContainText("2026-12-10");
});

test("the due date follows the reviewer's decision on the deadline", async ({ page }) => {
  await mockBackend(page);
  await page.goto(`/result/${JOB_ID}`);
  const panel = page.getByRole("complementary", { name: "Review this value" });
  await page.locator('[data-field="deadline"]').click();

  // Asked the sender: waiting, before tasks are even added.
  await panel.getByRole("button", { name: "Can't tell, ask the sender" }).click();
  await panel.getByLabel("What do you need the sender to confirm?").fill("Please confirm.");
  await panel.getByRole("button", { name: "Save and ask the sender" }).click();
  await expect(task(page)).toContainText("Waiting for sender");
  await expect(task(page)).not.toContainText("2026-12-10");

  // Undone: back to needing a person.
  await panel.getByRole("button", { name: "Undo this decision" }).click();
  await expect(task(page)).toContainText("Due date needs a person");

  // Confirmed: the extracted date shows as normal.
  await panel.getByRole("button", { name: "Matches the scan" }).click();
  await expect(task(page)).toContainText("Due 2026-12-10");
  await expect(task(page)).not.toContainText("needs a person");
  await expect(task(page)).not.toContainText("Corrected by reviewer");
});

test("a traced deadline shows its due date without review", async ({ page }) => {
  await mockBackend(page, TRACED_DEADLINE);
  await page.goto(`/result/${JOB_ID}`);
  await expect(page.locator('[data-field="deadline"] [data-status]')).toHaveText("Traced");
  await expect(task(page)).toContainText("Due 2026-12-10");
  await expect(task(page)).not.toContainText("needs a person");
});

test("a reviewer confirms, corrects and escalates, and every decision is logged", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(String(error)));

  const { posted } = await mockBackend(page);
  await page.goto(`/result/${JOB_ID}`);
  const bar = page.getByTestId("review-bar");
  const panel = page.getByRole("complementary", { name: "Review this value" });

  // Confirm the traced sender. It never needed a person, so the bar is unchanged.
  await page.locator('[data-field="sender"]').click();
  await panel.getByRole("button", { name: "Matches the scan" }).click();
  await expect(panel.getByText("Confirmed by reviewer")).toBeVisible();
  await expect(bar).toHaveText("4 values found. 2 traced to the scan. 2 need a person.");

  // Correct the flagged deadline, with a note on what the page shows.
  await page.locator('[data-field="deadline"]').click();
  await expect(panel.getByText("The deadline is before the letter's own date.")).toBeVisible();
  await panel.getByRole("button", { name: "Correct it" }).click();
  const save = panel.getByRole("button", { name: "Save correction" });
  await expect(save).toBeDisabled();
  await panel.getByLabel("Correct value").fill("2027-01-10");
  await panel.getByLabel("What did you see on the page?").fill("The letter says 10 January 2027.");
  await save.click();
  await expect(bar).toHaveText("4 values found. 2 traced to the scan. 1 still needs a person.");

  // Escalate the unverified amount.
  await page.locator('[data-field="amount"]').click();
  await panel.getByRole("button", { name: "Can't tell, ask the sender" }).click();
  await panel
    .getByLabel("What do you need the sender to confirm?")
    .fill("Amount is only written in words.");
  await panel.getByRole("button", { name: "Save and ask the sender" }).click();

  await expect(bar).toHaveText("4 values found. 2 traced to the scan. Review complete.");
  await expect(task(page)).toContainText("Due 2027-01-10 · Corrected by reviewer");

  const addTasks = page.getByRole("button", { name: "Add to my tasks" });
  await expect(addTasks).toBeEnabled();
  await addTasks.click();
  await expect(page.getByText("Added to your tasks.")).toBeVisible();
  await expect(page.getByText("Waiting for sender").first()).toBeVisible();

  await page.getByText("Review log").click();
  const rows = page.getByTestId("review-log-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Amount is only written in words.");
  await expect(rows.nth(1)).toContainText("2027-01-10");
  await expect(rows.nth(2)).toContainText("Finanzamt Musterstadt");

  // The client never sends originals: those come from the server.
  expect(posted).toHaveLength(3);
  for (const body of posted) {
    expect(body).not.toHaveProperty("original_value");
    expect(body).not.toHaveProperty("original_confidence");
  }
  expect(errors).toEqual([]);
});
