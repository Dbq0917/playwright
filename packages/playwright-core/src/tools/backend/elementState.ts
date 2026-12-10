/**
 * Copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import * as z from 'zod';
import { asLocator } from '@isomorphic/locatorGenerators';
import { locatorOrSelectorAsSelector } from '@isomorphic/locatorParser';

import { defineTabTool } from './tool';

import type * as playwright from '../../..';

// The element is observed for this long before it is reported as absent.
// This keeps the answer bounded while giving elements that are still
// rendering a chance to show up, so the same page always gets the same answer.
const stabilityWindowMs = 200;
const pollingIntervalMs = 50;

const selectorTargetDescription = 'A unique element selector or locator, e.g. "button#submit" or "getByRole(\'button\', { name: \'Submit\' })". Selectors are re-queried on every check, so the result stays correct after the page re-renders the element. Do not pass a snapshot ref like "e3": refs are bound to a single snapshot and go stale on re-render.';

type ElementState = 'present' | 'absent' | 'pending';

const elementState = defineTabTool({
  capability: 'core',
  schema: {
    name: 'browser_element_state',
    title: 'Element state',
    description: `Check whether an element is present, absent, or pending, and return exactly one of the three. "present" means a matching element is visible, "absent" means no matching element shows up during a short bounded observation window, and "pending" means an element matches but is not visible yet. The check re-queries a locator instead of reusing a stored element handle, so the same target keeps working after the page re-renders it.`,
    inputSchema: z.object({
      target: z.string().describe(selectorTargetDescription),
    }),
    type: 'readOnly',
  },

  handle: async (tab, params, response, signal) => {
    if (params.target.match(/^(f\d+)?e\d+$/)) {
      response.addError(`Snapshot refs such as "${params.target}" cannot be re-resolved after a re-render. Pass a selector or a locator instead.`);
      return;
    }
    const testIdAttribute = tab.context.config.testIdAttribute || 'data-testid';
    const selector = locatorOrSelectorAsSelector('javascript', params.target, testIdAttribute);
    if (!selector) {
      response.addError(`"${params.target}" is not a valid selector or locator.`);
      return;
    }
    const locator = tab.page.locator(selector);
    const windowMs = stabilityWindowMs;
    const state = await probeState(locator, windowMs, signal);
    const resolved = asLocator('javascript', selector);

    response.addCode(`// Element state: ${state}`);
    response.addCode(`const state = await ${probeExpression(resolved, windowMs)};`);
    response.addTextResult(`Element is ${state}`);
  },
});

async function probeState(locator: playwright.Locator, windowMs: number, signal: AbortSignal): Promise<ElementState> {
  const deadline = Date.now() + windowMs;
  let sawHiddenMatch = false;

  while (true) {
    if (await locator.count() > 0) {
      if (await locator.first().isVisible().catch(() => false))
        return 'present';
      sawHiddenMatch = true;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0)
      return sawHiddenMatch ? 'pending' : 'absent';
    await delay(Math.min(pollingIntervalMs, remaining), signal);
  }
}

function probeExpression(resolved: string, windowMs: number): string {
  return `(async () => {
  const locator = page.${resolved}.first();
  const deadline = Date.now() + ${windowMs};
  while (Date.now() < deadline) {
    if (await locator.isVisible().catch(() => false))
      return 'present';
    await new Promise(resolve => setTimeout(resolve, ${pollingIntervalMs}));
  }
  return (await locator.count()) > 0 ? 'pending' : 'absent';
})()`;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export default [
  elementState,
];
