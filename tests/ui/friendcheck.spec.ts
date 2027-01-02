import { expect, test } from "@playwright/test";

test("creator and participant journeys work on desktop and mobile", async ({
  page,
}, testInfo) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const apiFailures: string[] = [];
  let createQuizRequests = 0;
  const appOrigin = "http://127.0.0.1:3000";

  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/quizzes" &&
      request.method() === "POST"
    ) {
      createQuizRequests += 1;
    }
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      message.location().url.startsWith(appOrigin)
    ) {
      consoleErrors.push(message.text());
    }
  });
  page.on("response", (response) => {
    if (response.url().includes("/api/") && response.status() >= 500) {
      apiFailures.push(`${response.status()} ${response.url()}`);
    }
  });
  page.on("requestfailed", (request) => {
    if (request.url().startsWith(appOrigin)) {
      apiFailures.push(`Request failed: ${request.url()}`);
    }
  });

  const assertNoHorizontalOverflow = async () => {
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(fits, "page should not overflow horizontally").toBeTruthy();
  };

  const assertNoHardcodedThemeUtilities = async () => {
    const hardcoded = await page.locator("[class]").evaluateAll((elements) => {
      const fixedColor =
        /^(?:[a-z-]+:)*(?:bg|text|border|from|via|to|placeholder|divide|ring|outline|accent|decoration|fill|stroke)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-|\/|$)/i;
      const arbitraryHex =
        /^(?:[a-z-]+:)*(?:bg|text|border|from|via|to|placeholder|divide|ring|outline|accent|decoration|fill|stroke)-\[#(?:[0-9a-f]{3,8})\]$/i;
      return elements.flatMap((element) =>
        Array.from(element.classList)
          .filter((name) => fixedColor.test(name) || arbitraryHex.test(name))
          .map((name) => name),
      );
    });
    expect(
      hardcoded,
      "UI must use semantic theme tokens, not fixed color utilities",
    ).toEqual([]);
  };

  const assertScoreActionContrast = async (
    locator: import("@playwright/test").Locator,
    label: string,
  ) => {
    const contrast = await locator.evaluate(async (element) => {
      // Wait for color transitions started by emulateMedia() before sampling.
      await Promise.all(
        element
          .getAnimations()
          .map((animation) => animation.finished.catch(() => undefined)),
      );

      const style = getComputedStyle(element);
      const foregroundColor = style.color;
      const backgroundColor = style.backgroundColor;
      const parse = (value: string) =>
        value
          .match(/[\d.]+/g)
          ?.slice(0, 3)
          .map(Number) ?? [];
      const foreground = parse(foregroundColor);
      const background = parse(backgroundColor);
      const luminance = (channels: number[]) => {
        const linear = channels.map((channel) => {
          const normalized = channel / 255;
          return normalized <= 0.04045
            ? normalized / 12.92
            : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
      };
      const values = [luminance(foreground), luminance(background)].sort(
        (a, b) => b - a,
      );
      return {
        ratio: (values[0] + 0.05) / (values[1] + 0.05),
        foregroundColor,
        backgroundColor,
      };
    });
    expect(
      contrast.ratio,
      `${label} must meet WCAG AA text contrast; foreground: ${contrast.foregroundColor}, background: ${contrast.backgroundColor}, ratio: ${contrast.ratio.toFixed(4)}:1`,
    ).toBeGreaterThanOrEqual(4.5);
  };

  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await assertNoHardcodedThemeUtilities();
  await page.screenshot({
    path: testInfo.outputPath("home-dark.png"),
    fullPage: true,
  });
  await expect
    .poll(() =>
      page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    )
    .toBe("rgb(16, 19, 24)");
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).color))
    .toBe("rgb(237, 241, 247)");
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--color-hover-surface")
          .trim(),
      ),
    )
    .toBe("#303b49");
  const openQuizButton = page.getByRole("button", { name: "Open Quiz" });
  await expect(openQuizButton).toHaveCSS(
    "background-color",
    "rgb(237, 241, 247)",
  );
  await expect(openQuizButton).toHaveCSS("color", "rgb(16, 19, 24)");
  const headerNewQuiz = page.getByRole("button", { name: "New Quiz" });
  await expect(headerNewQuiz).toHaveCSS(
    "background-color",
    "rgb(141, 167, 255)",
  );
  await expect(headerNewQuiz).toHaveCSS("color", "rgb(16, 19, 24)");

  await page.emulateMedia({ colorScheme: "light" });
  await expect
    .poll(() =>
      page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    )
    .toBe("rgb(247, 247, 244)");
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).color))
    .toBe("rgb(20, 20, 19)");
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--color-hover-surface")
          .trim(),
      ),
    )
    .toBe("#ecece7");
  await page.screenshot({
    path: testInfo.outputPath("home-light.png"),
    fullPage: true,
  });
  await page.getByText("Privacy and data retention").click();
  await expect(
    page.getByText(
      /restore it using the quiz link or ID and original recovery code for 30 days/i,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create a Quiz" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Help & Support" }).click();
  await expect(
    page.getByRole("heading", { name: "Help & Support" }),
  ).toBeVisible();
  await expect(page.getByLabel("Category")).toBeVisible();
  await expect(page.getByLabel("What happened?")).toBeVisible();
  await expect(page.getByLabel(/Email address/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Submit report" }),
  ).toBeVisible();
  await assertNoHorizontalOverflow();
  await page.getByRole("button", { name: "FriendCheck" }).click();
  await expect(page.getByRole("button", { name: "Open Quiz" })).toBeVisible();

  await page.getByRole("button", { name: "Create a Quiz" }).click();

  const quizTitle = `UI Audit ${Date.now()}`;
  const updatedTitle = `${quizTitle} Updated`;
  await page.getByLabel("Quiz title").fill(quizTitle);
  await page.getByLabel("Your name").fill("UI Auditor");

  const prompts = page.getByPlaceholder("Write your question...");
  const firstOptions = page.getByPlaceholder("Option 1");
  const secondOptions = page.getByPlaceholder("Option 2");

  await expect(prompts).toHaveCount(5);
  for (let index = 0; index < 5; index += 1) {
    await prompts.nth(index).fill(`Question ${index + 1}?`);
    await firstOptions.nth(index).fill(`Choice 1 for question ${index + 1}`);
    await secondOptions.nth(index).fill(`Choice 2 for question ${index + 1}`);
  }

  const unlabeledInputs = await page.locator("input").evaluateAll(
    (elements) =>
      elements.filter((element) => {
        const input = element as HTMLInputElement;
        return !input.labels?.length && !input.getAttribute("aria-label");
      }).length,
  );
  expect(unlabeledInputs, "form inputs should have accessible labels").toBe(0);

  // Preview first; no recovery code or publish receipt exists until confirmation.
  const previewButton = page.getByRole("button", { name: "Preview Quiz" });
  await previewButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Private creator preview")).toBeVisible();
  await assertNoHardcodedThemeUtilities();
  await expect(
    page.getByText("Correct answer", { exact: false }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Confirm & Publish" }),
  ).toBeVisible();
  await expect(page.getByTestId("recovery-code-value")).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("creator-preview-light.png"),
    fullPage: true,
  });
  await page.emulateMedia({ colorScheme: "dark" });
  const confirmPublish = page.getByRole("button", {
    name: "Confirm & Publish",
  });
  await expect(confirmPublish).toHaveCSS(
    "background-color",
    "rgb(141, 167, 255)",
  );
  await expect(confirmPublish).toHaveCSS("color", "rgb(16, 19, 24)");
  await page.emulateMedia({ colorScheme: "light" });
  expect(createQuizRequests).toBe(0);
  await page.getByRole("button", { name: "Confirm & Publish" }).click();
  await expect.poll(() => createQuizRequests).toBe(1);

  await expect(page.getByTestId("recovery-code-value")).toHaveText(
    /^FC-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/,
  );
  const recoveryCode = (
    await page.getByTestId("recovery-code-value").textContent()
  )?.trim();
  const shareUrlText = await page.getByText(/\?quiz=/).textContent();
  expect(recoveryCode).toBeTruthy();
  expect(shareUrlText).toBeTruthy();
  const quizSlug = new URL(shareUrlText!.trim()).searchParams.get("quiz");
  expect(quizSlug).toBeTruthy();

  await page
    .getByLabel("I have saved my recovery code in a safe place.")
    .check();
  await page.emulateMedia({ colorScheme: "dark" });
  const openQuizLink = page.getByRole("button", { name: "Open Quiz Link" });
  await expect(openQuizLink).toHaveCSS(
    "background-color",
    "rgb(141, 167, 255)",
  );
  await expect(openQuizLink).toHaveCSS("color", "rgb(16, 19, 24)");
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByRole("button", { name: "Open Quiz Link" }).click();
  await page.getByLabel(/Nickname/).fill("Participant 1");
  await page.getByRole("button", { name: "Start Quiz" }).click();
  await expect(
    page.getByRole("button", { name: "Create Your Own Quiz" }),
  ).toHaveCount(0);
  await assertNoHardcodedThemeUtilities();

  for (let index = 0; index < 5; index += 1) {
    await page
      .getByRole("button", {
        name: new RegExp(`Choice 1 for question ${index + 1}`),
      })
      .click();
    await page
      .getByRole("button", {
        name: index === 4 ? "Submit & See Results" : "Next Question",
      })
      .click();
  }

  await expect(page.getByText("FriendCheck Score Card")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Answer Review" }),
  ).toBeVisible();
  const createOwnQuiz = page.getByRole("button", {
    name: "Create Your Own Quiz",
  });
  await expect(createOwnQuiz).toBeVisible();
  await assertNoHardcodedThemeUtilities();
  await page.screenshot({
    path: testInfo.outputPath("score-card-light.png"),
    fullPage: true,
  });
  await page.emulateMedia({ colorScheme: "dark" });
  const scoreHeader = page.getByText("FriendCheck Score Card").locator("..");
  await expect(scoreHeader).toHaveCSS("background-color", "rgb(32, 43, 71)");
  await expect(scoreHeader.locator("p").first()).toHaveCSS(
    "color",
    "rgb(141, 167, 255)",
  );
  const whatsAppShare = page.getByRole("link", { name: "Share on WhatsApp" });
  const copyChallenge = page.getByRole("button", { name: "Copy Challenge" });
  await assertScoreActionContrast(
    whatsAppShare,
    "WhatsApp share in dark theme",
  );
  await assertScoreActionContrast(
    copyChallenge,
    "Copy Challenge in dark theme",
  );
  await page.emulateMedia({ colorScheme: "light" });
  await assertScoreActionContrast(
    whatsAppShare,
    "WhatsApp share in light theme",
  );
  await assertScoreActionContrast(
    copyChallenge,
    "Copy Challenge in light theme",
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({
    path: testInfo.outputPath("score-card-dark.png"),
    fullPage: true,
  });
  await createOwnQuiz.click();
  await expect(
    page.getByRole("heading", { name: "Create a New Quiz" }),
  ).toBeVisible();
  await expect(page.getByLabel("Quiz title")).toHaveValue("");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("button", { name: "Open Quiz" })).toBeVisible();
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByRole("button", { name: /^(My Quizzes|Quizzes)$/ }).click();
  await page.getByRole("button", { name: "Manage" }).first().click();
  await page.emulateMedia({ colorScheme: "dark" });
  const copyShareLink = page.getByRole("button", { name: "Copy Share Link" });
  await expect(copyShareLink).toHaveCSS(
    "background-color",
    "rgb(141, 167, 255)",
  );
  await expect(copyShareLink).toHaveCSS("color", "rgb(16, 19, 24)");
  await copyShareLink.click();
  const toast = page.getByRole("status");
  await expect(toast).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) < 640) {
    await expect(toast).not.toHaveCSS("top", "auto");
    const toastBox = await toast.boundingBox();
    const accuracyBox = await page
      .getByText("Average accuracy", { exact: true })
      .boundingBox();
    expect(toastBox).not.toBeNull();
    expect(accuracyBox).not.toBeNull();
    if (toastBox && accuracyBox) {
      const overlaps =
        toastBox.x < accuracyBox.x + accuracyBox.width &&
        toastBox.x + toastBox.width > accuracyBox.x &&
        toastBox.y < accuracyBox.y + accuracyBox.height &&
        toastBox.y + toastBox.height > accuracyBox.y;
      expect(overlaps, "mobile toast must not cover Average accuracy").toBe(
        false,
      );
    }
  }
  await expect(toast).toHaveCSS("background-color", "rgb(237, 241, 247)");
  await expect(toast).toHaveCSS("color", "rgb(16, 19, 24)");
  // Keep transient notifications out of the saved visual checkpoint.
  await expect(toast).toBeHidden();

  await expect(page.getByRole("heading", { name: quizTitle })).toBeVisible();
  await assertNoHardcodedThemeUtilities();
  await page.screenshot({
    path: testInfo.outputPath("creator-dashboard-dark.png"),
    fullPage: true,
  });
  await assertNoHorizontalOverflow();

  const leaderboardTab = page.getByRole("tab", { name: "Leaderboard" });
  await leaderboardTab.click();
  await expect(page.getByText("Participant 1")).toBeVisible();

  const participantsTab = page.getByRole("tab", { name: "Participants (1)" });
  await participantsTab.click();
  await expect(page.getByText("Participant 1")).toBeVisible();
  await page.getByRole("button", { name: /Participant 1/ }).click();
  await expect(page.getByText("Question 1?")).toBeVisible();
  await expect(
    page.getByText("Picked: Choice 1 for question 1", { exact: true }),
  ).toBeVisible();

  const whatsAppInvite = page.getByRole("link", { name: "WhatsApp Invite" });
  await expect(whatsAppInvite).toHaveAttribute("href", /wa\.me/);

  // After the first submission, only presentation details may be edited.
  await page.getByRole("button", { name: "Edit Details" }).click();
  await page.getByLabel("Quiz title").fill(updatedTitle);
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByRole("heading", { name: updatedTitle })).toBeVisible();

  // Verify that sign-out and the one-time recovery code restore creator access.
  await page.getByRole("button", { name: "Lock & sign out" }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  const unlockDashboard = page.getByRole("button", {
    name: "Unlock Dashboard",
  });
  await expect(unlockDashboard).toHaveCSS(
    "background-color",
    "rgb(237, 241, 247)",
  );
  await expect(unlockDashboard).toHaveCSS("color", "rgb(16, 19, 24)");
  await page.getByLabel("Quiz link or code").fill(quizSlug!);
  await page.getByLabel("Recovery code").fill(recoveryCode!);
  await page.getByRole("button", { name: "Unlock Dashboard" }).click();
  await expect(page.getByRole("heading", { name: updatedTitle })).toBeVisible();

  // Delete and explicitly restore inside the 30-day recovery window.
  await page.getByRole("button", { name: "Delete" }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  const confirmDelete = page.getByRole("button", {
    name: "Confirm",
    exact: true,
  });
  await expect(confirmDelete).toHaveCSS(
    "background-color",
    "rgb(255, 146, 146)",
  );
  await expect(confirmDelete).toHaveCSS("color", "rgb(36, 19, 21)");
  await expect(
    page.getByText(
      /restore it using the quiz link or ID and recovery code within 30 days/i,
    ),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("delete-confirmation-dark.png"),
    fullPage: true,
  });
  await assertNoHorizontalOverflow();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(
    page.getByText(/restored with its recovery code for 30 days/i),
  ).toBeVisible();
  await page.getByLabel("Quiz link or code").fill(quizSlug!);
  await page.getByLabel("Recovery code").fill(recoveryCode!);
  await page.getByRole("button", { name: "Restore Deleted Quiz" }).click();
  await expect(page.getByRole("heading", { name: updatedTitle })).toBeVisible();
  const reopenQuiz = page.getByRole("button", { name: "Reopen Quiz" });
  await expect(reopenQuiz).toBeVisible();
  await expect(reopenQuiz).toBeEnabled();
  // Wait for the restore flow and its success notification to settle before capture.
  await expect(page.getByRole("status")).toBeHidden();
  await assertNoHardcodedThemeUtilities();
  await page.emulateMedia({ colorScheme: "light" });
  await page.screenshot({
    path: testInfo.outputPath("restored-quiz-light.png"),
    fullPage: true,
  });
  await assertNoHorizontalOverflow();

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(apiFailures).toEqual([]);
});

test("Creator Space default quiz language is applied to new quizzes", async ({
  page,
}) => {
  const appOrigin = "http://127.0.0.1:3000";
  await page.goto("/");
  const createSpaceStatus = await page.evaluate(async () => {
    const response = await fetch("/api/creator-space", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceLabel: "Language preference test" }),
    });
    return response.status;
  });
  expect(createSpaceStatus).toBe(201);

  const updatePreferencesStatus = await page.evaluate(async () => {
    const response = await fetch("/api/creator-space/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expectedRevision: 1, locale: "hi" }),
    });
    return response.status;
  });
  expect(updatePreferencesStatus).toBe(200);
  await page.reload();

  let submittedPayload: Record<string, unknown> | null = null;
  page.on("request", (request) => {
    if (
      request.url().startsWith(`${appOrigin}/api/quizzes`) &&
      request.method() === "POST"
    ) {
      submittedPayload = request.postDataJSON() as Record<string, unknown>;
    }
  });

  await page.getByRole("button", { name: /^(Creator Space|Space)$/ }).click();
  await page
    .getByRole("tab", {
      name: /^(Settings|Recovery & Settings)$/,
    })
    .click();
  await expect(page.getByLabel("Default quiz language")).toHaveValue("hi");

  await page
    .getByRole("main")
    .getByRole("button", { name: "New Quiz" })
    .click();
  await page.getByLabel("Quiz title").fill("Hindi default language test");
  await page.getByLabel("Your name").fill("Language Tester");
  const prompts = page.getByPlaceholder("Write your question...");
  const firstOptions = page.getByPlaceholder("Option 1");
  const secondOptions = page.getByPlaceholder("Option 2");
  for (let index = 0; index < 5; index += 1) {
    await prompts.nth(index).fill(`Language question ${index + 1}?`);
    await firstOptions.nth(index).fill(`First choice ${index + 1}`);
    await secondOptions.nth(index).fill(`Second choice ${index + 1}`);
  }

  await page.getByRole("button", { name: "Preview Quiz" }).click();
  await page.getByRole("button", { name: "Confirm & Publish" }).click();
  await expect.poll(() => submittedPayload?.["locale"]).toBe("hi");
});

test("Creator Space checks production state and exposes explicit Drive sync", async ({
  page,
}) => {
  await page.goto("/");
  const createSpaceStatus = await page.evaluate(async () => {
    const response = await fetch("/api/creator-space", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ deviceLabel: "Drive sync UI test" }),
    });
    return response.status;
  });
  expect(createSpaceStatus).toBe(201);

  const isSpaceAuthenticated = async () =>
    page.evaluate(async () => {
      const response = await fetch("/api/creator-space", {
        credentials: "include",
      });
      if (!response.ok) return false;
      const result = (await response.json()) as {
        authenticated?: boolean;
      };
      return result.authenticated === true;
    });

  await expect.poll(isSpaceAuthenticated).toBe(true);
  await page.reload();
  await expect.poll(isSpaceAuthenticated).toBe(true);
  await page.getByRole("button", { name: /^(Creator Space|Space)$/ }).click();
  await expect(
    page.getByRole("heading", { name: "Creator Space", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("tab", {
      name: /^(Settings|Recovery & Settings)$/,
    })
    .click();
  await expect(
    page.getByRole("heading", { name: "Optional Google Drive backup" }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Backup recovery code (for sync or restore)"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sync with Drive" }),
  ).toBeVisible();
  await expect(page.getByText(/Production state:/)).toContainText("revision", {
    timeout: 10_000,
  });
});
