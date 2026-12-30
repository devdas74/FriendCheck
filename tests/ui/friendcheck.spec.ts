import { expect, test } from '@playwright/test';

test('creator publishes a quiz, a friend submits it, and creator reviews the result', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create a Quiz' })).toBeVisible();
  await page.getByRole('button', { name: 'Create a Quiz' }).click();

  const quizTitle = `UI Audit ${Date.now()}`;
  await page.getByLabel('Quiz title').fill(quizTitle);
  await page.getByLabel('Your name').fill('UI Auditor');

  const prompts = page.getByPlaceholder('Write your question...');
  const firstOptions = page.getByPlaceholder('Option 1');
  const secondOptions = page.getByPlaceholder('Option 2');

  await expect(prompts).toHaveCount(5);
  for (let index = 0; index < 5; index += 1) {
    await prompts.nth(index).fill(`Question ${index + 1}?`);
    await firstOptions.nth(index).fill(`Choice 1 for question ${index + 1}`);
    await secondOptions.nth(index).fill(`Choice 2 for question ${index + 1}`);
  }

  await page.getByRole('button', { name: 'Publish & Get Recovery Code' }).click();
  await expect(page.getByTestId('recovery-code-value')).toHaveText(
    /^FC-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/,
  );

  await page.getByLabel('I have saved my recovery code in a safe place.').check();
  await page.getByRole('button', { name: 'Open Quiz Link' }).click();
  await page.getByLabel(/Nickname/).fill('Participant 1');
  await page.getByRole('button', { name: 'Start Quiz' }).click();

  for (let index = 0; index < 5; index += 1) {
    await page
      .getByRole('button', { name: new RegExp(`Choice 1 for question ${index + 1}`) })
      .click();
    await page
      .getByRole('button', {
        name: index === 4 ? 'Submit & See Results' : 'Next Question',
      })
      .click();
  }

  await expect(page.getByText('FriendCheck Score Card')).toBeVisible();
  await page.getByRole('button', { name: 'My Quizzes' }).click();
  await page.getByRole('button', { name: 'Manage' }).first().click();

  await expect(page.getByRole('heading', { name: quizTitle })).toBeVisible();
  const participantsTab = page.getByRole('tab', { name: 'Participants (1)' });
  await expect(participantsTab).toBeVisible();
  await participantsTab.click();
  await expect(page.getByText('Participant 1')).toBeVisible();

  expect(pageErrors).toEqual([]);
});
