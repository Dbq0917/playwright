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

import { test, expect } from './fixtures';

test('reports present for a visible element', async ({ client, server }) => {
  server.setContent('/', `<body><button id="submit">Submit</button></body>`, 'text/html');

  await client.callTool({
    name: 'browser_navigate',
    arguments: { url: server.PREFIX },
  });

  expect(await client.callTool({
    name: 'browser_element_state',
    arguments: { target: '#submit' },
  })).toHaveResponse({
    result: 'Element is present',
  });
});

test('reports absent within the bounded window for an element that never appears', async ({ client, server }) => {
  server.setContent('/', `<body><div>Static content</div></body>`, 'text/html');

  await client.callTool({
    name: 'browser_navigate',
    arguments: { url: server.PREFIX },
  });

  const started = Date.now();
  expect(await client.callTool({
    name: 'browser_element_state',
    arguments: { target: '#never-appears' },
  })).toHaveResponse({
    result: 'Element is absent',
  });
  const elapsed = Date.now() - started;

  // Not the instant false-negative, and decided well before the action timeout.
  expect(elapsed).toBeGreaterThanOrEqual(180);
  expect(elapsed).toBeLessThan(2000);
});

test('reports absent after a present element is removed', async ({ client, server }) => {
  server.setContent('/', `
    <body>
      <button id="ephemeral">Ephemeral</button>
    </body>
  `, 'text/html');

  await client.callTool({
    name: 'browser_navigate',
    arguments: { url: server.PREFIX },
  });

  expect(await client.callTool({
    name: 'browser_element_state',
    arguments: { target: '#ephemeral' },
  })).toHaveResponse({
    result: 'Element is present',
  });

  await client.callTool({
    name: 'browser_evaluate',
    arguments: { function: '() => document.querySelector(\'#ephemeral\').remove()' },
  });

  const started = Date.now();
  expect(await client.callTool({
    name: 'browser_element_state',
    arguments: { target: '#ephemeral' },
  })).toHaveResponse({
    result: 'Element is absent',
  });
  expect(Date.now() - started).toBeLessThan(2000);
});

test('reports pending for a matching element that is not visible yet', async ({ client, server }) => {
  server.setContent('/', `
    <body>
      <button id="later" style="display:none">Later</button>
    </body>
  `, 'text/html');

  await client.callTool({
    name: 'browser_navigate',
    arguments: { url: server.PREFIX },
  });

  expect(await client.callTool({
    name: 'browser_element_state',
    arguments: { target: '#later' },
  })).toHaveResponse({
    result: 'Element is pending',
  });
});

test('turns pending into present when the element becomes visible inside the window', async ({ client, server }) => {
  server.setContent('/', `
    <body>
      <button id="later" style="display:none">Later</button>
      <script>
        setTimeout(() => {
          document.querySelector('#later').style.display = 'block';
        }, 80);
      </script>
    </body>
  `, 'text/html');

  await client.callTool({
    name: 'browser_navigate',
    arguments: { url: server.PREFIX },
  });

  expect(await client.callTool({
    name: 'browser_element_state',
    arguments: { target: '#later' },
  })).toHaveResponse({
    result: 'Element is present',
  });
});

test('keeps working after the element is re-rendered', async ({ client, server }) => {
  server.setContent('/', `
    <body>
      <div id="host"><button id="target">Target</button></div>
      <script>
        window.redraw = () => {
          document.querySelector('#host').innerHTML = '<button id="target">Target</button>';
        };
      </script>
    </body>
  `, 'text/html');

  await client.callTool({
    name: 'browser_navigate',
    arguments: { url: server.PREFIX },
  });

  expect(await client.callTool({
    name: 'browser_element_state',
    arguments: { target: '#target' },
  })).toHaveResponse({
    result: 'Element is present',
  });

  await client.callTool({
    name: 'browser_evaluate',
    arguments: { function: '() => window.redraw()' },
  });

  // The locator is re-queried, so the new element instance is found.
  expect(await client.callTool({
    name: 'browser_element_state',
    arguments: { target: '#target' },
  })).toHaveResponse({
    result: 'Element is present',
  });
});

test('returns the same state on repeated calls for the same page', async ({ client, server }) => {
  server.setContent('/', `<body><button id="submit">Submit</button></body>`, 'text/html');

  await client.callTool({
    name: 'browser_navigate',
    arguments: { url: server.PREFIX },
  });

  const results: string[] = [];
  for (let i = 0; i < 3; i++) {
    const response = await client.callTool({
      name: 'browser_element_state',
      arguments: { target: '#submit' },
    });
    results.push(response.content.map(part => 'text' in part ? part.text : '').join('\n'));
  }
  expect(new Set(results).size).toBe(1);
  expect(results[0]).toContain('Element is present');
});

test('rejects snapshot refs because they go stale on re-render', async ({ client, server }) => {
  server.setContent('/', `<body><button>Submit</button></body>`, 'text/html');

  await client.callTool({
    name: 'browser_navigate',
    arguments: { url: server.PREFIX },
  });

  expect(await client.callTool({
    name: 'browser_element_state',
    arguments: { target: 'e2' },
  })).toHaveResponse({
    error: expect.stringContaining('Snapshot refs such as "e2" cannot be re-resolved'),
    isError: true,
  });
});

test('reports an error for an invalid locator', async ({ client, server }) => {
  server.setContent('/', `<body></body>`, 'text/html');

  await client.callTool({
    name: 'browser_navigate',
    arguments: { url: server.PREFIX },
  });

  expect(await client.callTool({
    name: 'browser_element_state',
    arguments: { target: 'this is not a selector >>>' },
  })).toHaveResponse({
    isError: true,
  });
});
