![ChatExcerpt — Remember the line, but forgot the chat?](assets/banner.png)

[简体中文](README.zh-CN.md) · [Download ZIP](https://github.com/zeyuzhang-awesome/ChatExcerpt/releases/latest) · [Install](#install) · [Privacy and permissions](PRIVACY.md) · [MIT](LICENSE)

**ChatExcerpt** is a local-first Chrome extension for ChatGPT. Search the passages you saved across chats and jump back to the line you need. The interface follows Chrome’s language and supports English and Simplified Chinese. No API key or separate account is required.

## Try it in three steps

### 1. Save a sentence

Select part of a ChatGPT answer, click **Save excerpt**, and add a short note. Pick a highlight color and click **Save**.

![Selecting a sentence about exposure time in a sample answer](assets/01-save-en.png)

Choose **yellow, green or blue**. Click the selected color again for no fill, or expand the arrow for pink and purple. **A** turns the text red. **U** underlines it. Use either or both with any fill. Edit saved passages from the sidebar.

![Formatting preview with yellow fill, red text and underline](assets/format-en.png)

### 2. Find it across chats

Say you saved an explanation of long exposures. Months later, the only phrase you remember is “star trails.” If you wrote that phrase in your annotation, it will bring up the excerpt even if the original answer used different words.

![Searching for star trails returns an excerpt through an annotation](assets/02-find-en.png)

Search covers saved text, annotations, tags, folder names, source titles, URLs and nearby context. It does not index your entire chat history.

### 3. Jump back to the original passage

Click **Jump back**. The extension opens the source chat and tries to highlight the original sentence. If the answer was edited, the chat is inaccessible, or older messages have not loaded, open **Context** to read the saved surrounding text.

![The original sentence highlighted in the sample conversation](assets/03-return-en.png)

These examples use the extension UI with a fictional conversation in an isolated browser fixture.

## Install

1. In Chrome 116 or later, download **ChatExcerpt-v0.6.0.zip** from [Releases](https://github.com/zeyuzhang-awesome/ChatExcerpt/releases/latest) and extract it into a folder you plan to keep. No build step is needed.
2. Open `chrome://extensions/` in Chrome and turn on Developer mode.
3. Click **Load unpacked** and choose the **extension** folder containing `manifest.json`.
4. Refresh any open ChatGPT tabs. Select a sentence in an assistant reply to get started.

**Updating?** Export a full JSON backup first. Replace the files in the original extension folder, reload the existing extension, then refresh ChatGPT. Removing the extension clears its local data. Changing folders can put you in a separate library.

## Organize and export

Combine excerpts from different chats into a single note, drag them into order, or filter by tag and color. Export Markdown, HTML or Word, print to PDF, or use JSON for backup and restore. Exported documents can contain private source links. Press Ctrl+Enter or ⌘+Enter to save from the annotation editor.

**Word export** uses native Unicode text. If an older export looks garbled, export it again from your library. Cached images are embedded when possible. Remote images are linked. Equations can appear as TeX or text, and complex layouts may differ from the web page.

## Development

To run the offline regression test with Node.js, install Playwright and Chromium, then run the test. You can also set `CHROME_PATH` to an existing Chrome executable.

```sh
npm install --no-save playwright
npx playwright install chromium
node test-excerpt.cjs
```

The test uses simulated storage. For an additional test with a recent Chromium build that supports loading unpacked extensions via the DevTools Protocol, run `node test-extension.cjs`. It uses a temporary offline browser profile. For a bug report, include the extension version, browser version and a minimal example with fictional text. Please keep private conversations, links and backups out of public issues.

## Support ChatExcerpt

If this saved you an evening of scrolling, a star helps others find it. [Report a problem or suggest an improvement](https://github.com/zeyuzhang-awesome/ChatExcerpt/issues) using a fictional example.

## Origin

I wanted a way to return to a single useful line without remembering which long conversation it came from. I designed the workflow and tested it in daily use. ChatGPT and Codex generated the implementation from my requirements and feedback.

An independent project by [zeyuzhang-awesome](https://github.com/zeyuzhang-awesome). Not affiliated with or endorsed by OpenAI.
