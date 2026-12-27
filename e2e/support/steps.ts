import { writeFileSync } from 'node:fs';
import type { Page, TestInfo } from '@playwright/test';

/**
 * Counts what a person does in the browser for a task (#173, CA-09 walkthrough metrics): mouse clicks, command keys
 * (Enter, the function keys, Tab, Escape, the arrows), and field entries (a text field typed or pasted into, counted
 * once each time the person moves to it; a scanned barcode is one). Counted in the page, so the journeys need not
 * change how they act; kept in the tab's session storage, so it survives page loads.
 */
export async function countSteps(page: Page) {
  await page.addInitScript(() => {
    const KEY = 'e2e.steps';
    const read = () =>
      JSON.parse(sessionStorage.getItem(KEY) ?? '{"clicks":0,"keys":0,"fields":0}') as Record<string, number>;
    const add = (name: string) => {
      const counts = read();
      counts[name] += 1;
      sessionStorage.setItem(KEY, JSON.stringify(counts));
    };
    let lastField: EventTarget | null = null;
    // A click by the mouse; Enter on a button or in a form also fires one, with no click count (detail 0).
    window.addEventListener('click', (event) => event.isTrusted && event.detail > 0 && add('clicks'), true);
    // A command key: Enter, Escape, Tab, the function keys, the arrows. Typing is counted as field entries.
    // A command key also ends a field entry: the counter's search box takes one product after another.
    window.addEventListener(
      'keydown',
      (event) => {
        if (!event.isTrusted || event.key.length === 1) return;
        if (['Shift', 'Control', 'Alt', 'Meta', 'Backspace', 'Delete'].includes(event.key)) return;
        add('keys');
        lastField = null;
      },
      true,
    );
    const typed = (target: EventTarget | null) =>
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit'].includes(target.type));
    window.addEventListener(
      'input',
      (event) => {
        if (!typed(event.target)) return;
        if (event.target !== lastField) add('fields');
        lastField = event.target;
      },
      true,
    );
    window.addEventListener('focusin', (event) => {
      if (event.target !== lastField) lastField = null;
    });
  });
}

export type Steps = { clicks: number; keys: number; fields: number };

export async function readSteps(page: Page): Promise<Steps> {
  return page.evaluate(
    () => JSON.parse(sessionStorage.getItem('e2e.steps') ?? '{"clicks":0,"keys":0,"fields":0}') as Steps,
  );
}

/** The steps a task takes, from this call to `stop()`: written to the test's output and attached to the report. */
export async function measureTask(page: Page, testInfo: TestInfo, task: string) {
  const before = await readSteps(page);
  const started = Date.now();
  return {
    async stop(note?: string) {
      const after = await readSteps(page);
      const result = {
        task,
        clicks: after.clicks - before.clicks,
        keys: after.keys - before.keys,
        fields: after.fields - before.fields,
        seconds: Math.round((Date.now() - started) / 100) / 10,
        note,
      };
      const file = testInfo.outputPath(`steps ${task}.json`);
      writeFileSync(file, JSON.stringify(result, null, 2));
      await testInfo.attach(`steps ${task}`, { path: file, contentType: 'application/json' });
      return result;
    },
  };
}
