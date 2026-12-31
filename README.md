# Folio Editor

Folio Editor is a browser-based WYSIWYG Markdown editor with a TypeScript API. It shamelessly combines the editing experience of [mathcha.io](https://www.mathcha.io/) with the styling of [Wikipedia](https://en.wikipedia.org/).

Folio’s formula input is published as a separate library, [Forma](https://github.com/ideless/forma-input). It supports structural math editing and MathML display.

## Try the demo

Open the [live demo](https://ideless.github.io/folio-editor/) in Chrome. Click a numerator or denominator to edit it in place. To create a fraction while writing, press `$` to enter inline math, then type `\frac` and press Enter. Type `a`, Tab, `b`, then use Right Arrow to move out of the fraction and back into prose.

To use the demo offline, run `npm run demo:build` after installing dependencies and open `demo-dist/index.html`. It includes the scripts, fonts, styles and sample illustration in one HTML file.

The demo builds a table of contents from the document headings. Use Search to step through matches in the current view. Appearance controls the text size, page width and color scheme. On small screens, the menu button opens Contents and the type button opens Appearance.

The demo saves a single draft in browser local storage when available. Use the filename menu to import a copy of a Markdown file, start a document, rename it or restore the example. Export downloads a Markdown file. The sample graph uses the demo’s image resolver for `normal.svg`. Copy Markdown and Export embed the graph as a data URI in a reference definition. Some Markdown readers hide data images.

In browsers with file system access, such as desktop Chrome, choose **Open and sync file…** from the filename menu to edit an existing file in place. Choose **Save and sync as…** to write the current draft to a file. Folio saves the Markdown after you pause typing and loads external changes while the draft is up to date. If both copies change, sync stops. Export your draft before reopening the file to keep both versions.

**Stop syncing** leaves the draft in the editor. Switching documents or reloading the page also ends sync. Reopen the file to reconnect.

## Build locally

Use Node.js 24 or newer and Git. `npm ci` fetches Forma from GitHub at the revision pinned in `package.json` and builds it automatically.

```sh
npm ci
npm run dev
```

| Command | Result |
| --- | --- |
| `npm run build` | ES modules and declarations in `dist/` |
| `npm run demo:build` | Type-checked, self-contained `demo-dist/index.html` |
| `npm test` | DOM, Markdown, command, history and Forma integration tests |
| `npm run check:build` | Open `check-dist/index.html` in Chrome to run native editing checks |
| `npm run test:browser` | Playwright checks of the built demo and native editing page. Requires `npx playwright install chromium` |
| `npm pack` | Installable library archive |

## Embed with a bundler

Run `npm pack` here, then install the resulting archive in your project. npm installs Forma automatically from GitHub. This example assumes Folio is in `../folio-editor`.

```sh
npm install ../folio-editor/folio-editor-0.1.0.tgz
```

Mount into an empty element such as `<div id="editor"></div>`. Import the stylesheet once. It imports Forma’s CSS and bundled math, script and text fonts.

```ts
import { MarkdownEditor } from 'folio-editor'
import 'folio-editor/style.css'

const editor = new MarkdownEditor(document.querySelector<HTMLElement>('#editor')!, {
  value: '# Notes\n\nA **square** has area $s^2$.',
  onChange(markdown) {
    console.log(markdown)
  }
})

editor.focus()
editor.insertFormula('\\frac{a}{b}', true)
```

| API | Behavior |
| --- | --- |
| `value` | Read Markdown or replace the document. Assignment clears history and does not call `onChange`. |
| `mode`, `setMode('write' \| 'markdown')` | Inspect or switch between visual editing and editable Markdown. Returning from edited source starts a new visual history. |
| `execute(command)` | Use the current or last active selection. The argument is typed as `Command`. |
| `insertFormula(latex, display = false)` | Insert directly or replace the selection. Pass `true` for display math. |
| `focus()` | Focus the active editing surface. |
| `root`, `content` | Access the editor wrapper and visual editing element. |
| `destroy()` | Detach the editor, dispose of Forma, release history and remove document listeners. Call on unmount. |

Constructor options also include `toolbar: false`, `label`, `placeholder`, and `resolveImage(url)` for mapping stored image URLs to display URLs. The wrapper emits a bubbling `markdown-change` event with `detail.value`. The default theme uses sans-serif body text and ruled serif headings. Override `--fo-text`, `--fo-size`, `--fo-heading` and `--fo-ui` on `.fo-editor` to customize the typography. The main color variables are `--fo-ink`, `--fo-paper`, `--fo-accent`, `--fo-line` and `--fo-rule`.

Links and images accept any URL scheme. Folio sets `href` and `src` without filtering, including for pasted Markdown. Clicking a link in Write mode opens the link editor. If your application accepts untrusted Markdown, validate URLs before rendering it. A URL returned by `resolveImage` affects only the displayed image. The original URL stays in the Markdown.

## Custom atomic blocks

Register a `BlockExtension` for each kind of standalone marker. For example, this editor displays two field labels with an editable paragraph between them and another after the last label.

```ts
const editor = new MarkdownEditor(host, {
  value: '<!-- idea -->\n<!-- proof -->',
  blocks: [{
    match: /^<!-- (\w+) -->$/,
    render(match) {
      const label = document.createElement('div')
      label.className = 'field-label'
      label.textContent = match[1]
      return label
    },
    editable: false,
    deletable: false,
  }],
})
```

Folio uses the first expression that matches a whole, nonblank, top-level line. It checks loaded Markdown, pasted Markdown, and plain paragraphs as you type. Code blocks and math keep their contents. A renderer receives the regular expression match, including capture groups, and should return a fresh element each time. Undo and redo can call it again. Use `textContent` for untrusted text.

Blocks are atomic in Write mode, so `editable: false` is implicit. By default, Backspace and Delete can remove a block as a unit. Set `deletable: false` to reject edits that remove it, including replacements across a selection. Cutting a selection containing a protected block copies the Markdown and leaves the selection intact.

Serialization and copying use the original marker line, including spaces. Folio normalizes the blank lines between blocks. Switch to Markdown mode to edit or remove any marker directly.

## Commands and input

In Write mode, copying or cutting formatted text puts Markdown on the clipboard. Pasting it back into Folio restores inline styles and links, even when you copy part of a word. Select a whole heading, quote or list item to include its block formatting. Pasting into code inserts the clipboard text literally.

Block buttons and backslash commands toggle the current line. With a selection, they format every line it touches. Apply the same style again to return to paragraphs. For example, type `\h2` in the middle of a paragraph to make it a heading without moving the caret. Inline styles like `\bold` apply to the selection or to what you type next.

| Action | Command names | Keys or typing |
| --- | --- | --- |
| Choose a command | Type `\` in text or over a selection | Filter by name, arrows to move, Enter, Tab or Space to choose, Escape to close |
| Paragraph and headings | `paragraph`, `h1` through `h6` | One to six # characters then Space |
| Inline styles | `bold`, `italic`, `strike`, `code` | Mod+B, Mod+I, Mod+Shift+X, Mod+E |
| Link | `link` | Mod+K or click a link. Enter applies the popup, Escape cancels. |
| Lists | `bulletList`, `orderedList` | `-` or `1.` then Space |
| Other blocks | `quote`, `codeBlock`, `divider` | `>`, three backticks or `---` then Space |
| Table | `table` | Insert a table or open its menu from a cell |
| Math | `inline-math`, `math-container` | Mod+M or Mod+Shift+M, or use the Formula menu |
| History | `undo`, `redo` | Mod+Z, Mod+Shift+Z |

Mod is Control or Command. Some systems reserve Command+M for minimizing a window. Use Control+M or the menu there. Complete paired Markdown delimiters to format text while typing. Use Alt+Enter to exit a code block. Press Backspace or Delete in an empty list item, quote, heading or code block to turn it into an empty paragraph in place.

## Editing around formulas, code blocks and tables

Display formulas, code blocks and tables each have a full-height caret on either side. Click an edge or use Left and Right Arrow to reach it from nearby text or from inside the block. Two adjacent blocks share one caret position between them.

- Press an arrow toward the block to edit it, or away from it to return to the surrounding text. Home and End move across a whole block. Hold Shift while moving toward the block to select it as a unit.
- Enter inserts a fresh paragraph at the caret, even when a paragraph already follows. At the end of a list item, Enter starts the next item and Shift+Enter adds a paragraph in the same item.
- Typing or pasting inline text continues in the adjacent paragraph. If there is none, the editor creates one.
- Backspace at the right edge or Delete at the left edge replaces the block with an empty paragraph. Deleting away from a block removes a neighboring empty line or moves the caret into the neighboring text.
- At the start of the following paragraph, Backspace removes an empty paragraph and returns to the block edge. If the paragraph has content, Backspace removes the block and keeps the paragraph. Delete works the same way at the end of the preceding paragraph.

## Editing lists

Type `$$` or choose `\math-container` inside a list item to insert a display formula. Press Enter in the formula to continue writing in the same item. A formula can also be the first block in an item. Changing between bullets and numbers keeps the item's paragraphs, formulas, tables and nested lists together.

In Markdown, indent continuation lines to align with the first character after the list marker. Folio also accepts `$$x^2$$` on its own line and writes it with separate fences after editing.

```markdown
1. Square the expression.
   $$
   (x+1)^2 = x^2 + 2x + 1
   $$
   Collect the terms.
2. Check the result.
```

## Editing tables

Type `\table` and press Enter to insert three columns with a header and two body rows. You can also paste a GitHub Flavored Markdown table. Cells support inline formatting, links and inline math. Set column alignment in the Markdown separator row with `:---`, `:---:` or `---:`.

- Left and Right move through text, then cross into the previous or next cell in reading order.
- Up and Down follow wrapped lines, then move to the same column in the row above or below. At the top or bottom, they move outside the table. Reverse direction to return to the same cell.
- Tab and Shift+Tab move between cells. Enter moves down and Shift+Enter moves up. Only Tab from the last cell or Enter from the last row adds a row during navigation.
- Escape or Alt+Enter places the caret after the table from any cell.
- Type `\` in a cell to see table actions first, or choose `\table` to show only those actions. Use the arrow keys and Enter to choose a command.

| Command | Action |
| --- | --- |
| `\addRow`, `\addRowAbove` | Insert below the current row or above a body row |
| `\addColumn`, `\addColumnLeft` | Insert to the right or left |
| `\deleteRow`, `\deleteColumn` | Remove the current body row or column |
| `\deleteTable` | Replace the table with an empty paragraph |

The header is required for Markdown tables. Removing the last column removes the table. Undo restores the table and caret. Pass command names without the backslash to `execute()`.

## Editing formulas in place

Inline fractions use Forma’s compact sizing by default. Set `inlineFractions: 'full'` in the editor options to give numerators and denominators the same font size as in display math. This setting applies while reading and editing. It preserves the Markdown and respects explicit `\tfrac` and `\dfrac` sizes.

- Type `$` or `\inline-math` to start inline math. Type `$` again after the expression to continue writing. For a display formula use `\math-container` or two consecutive dollar signs. Type `\$` in prose for a literal dollar sign.
- Select text and press `\` to filter commands without editing the document. Choose a command to apply it to the selection or press Escape to keep the text selected. The formula commands use the selected text as their initial expression.
- LaTeX suggestions such as `\frac` and `\sqrt` appear only inside a formula. The original `formula` and `displayFormula` names remain available through `execute()` for existing applications.
- Click a formula or use Left or Right Arrow at its edge. Forma places the caret in the expression. The formatting toolbar stays in place. To edit the LaTeX source or change the dollar delimiters, switch to Markdown mode.
- Use `\` for symbol search, Tab and Shift+Tab for slots, and arrow keys for navigation. At the outer level, Enter, Escape, Tab or crossing an edge returns to the document. You can also click back into prose.
- Changes update Markdown as you type. While the field is active, undo and redo operate within Forma. After you leave, document undo restores the formula as it was before the editing session. Empty formulas stay in the document when you leave. Press Backspace or Delete inside an already empty formula to remove it.

## Scope

Folio targets short and medium notes in modern desktop Chrome. It uses browser content editing and native formatting commands, with a separate visual undo history of up to 80 DOM snapshots. Test mobile input, IMEs and other browsers in your application. The library does not persist or upload documents.

The Markdown subset includes headings, lists, emphasis, strikethrough, links, images, quotes, rules, code, tables and dollar-delimited math. Rich edits normalize Markdown, including spacing, delimiters and reference links. Tasks and arbitrary HTML have no dedicated editing support. HTML is treated as text. Pasting uses plain text parsed as Markdown. Remote Markdown images can load from their original URLs unless a resolver replaces them. Formula support follows Forma’s LaTeX subset. Expressions that fail to render retain their source.
