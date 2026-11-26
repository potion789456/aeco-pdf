# AECO PDF

A free PDF viewer and markup app for Windows, Android and iPhone/iPad. You can use it in place of Adobe Acrobat, Nitro or Bluebeam for everyday PDF work: open a PDF, mark it up, sign it and save it. Your markups are saved inside the PDF as ordinary annotations, so anyone opening the file in Acrobat, Bluebeam, Edge or Preview sees them, and can edit them there too.

**What it does**

| | |
|---|---|
| **Read** | Fast opening of big drawings, thumbnails, find text (Ctrl+F), zoom and pinch, page flip by scrolling past the edge |
| **Mark up** | Highlight, strike out, underline, pen, text box, sticky note, rectangle, ellipse, revision cloud, arrow, polyline |
| **Sign** | Draw your signature once, then click to place it on any PDF |
| **Measure** | Calibrate the scale, then measure lengths, areas and perimeters. Everything adds up in the Markups List (takeoff), which can be exported to CSV |
| **Pages** | Rotate, delete, reorder (drag thumbnails), insert blank pages, insert pages from another PDF, extract pages |
| **Review** | Status (Accepted / Rejected / Completed), comments, Tool Chest of saved styles, sheet hyperlinks, revision compare |
| **Save** | Save (Ctrl+S) writes back to the same file. Export Flattened PDF burns markups in for issue |

Everything runs on your own device. There is no account, no server and no upload.

---

## Part 1: Build the app (one-off, about 20 minutes, all in the web browser)

GitHub is a free website that stores the code and **builds the apps for you on its computers**, so you don't need to install anything.

### 1. Create a GitHub account
Go to **https://github.com/signup** and sign up (free). Pick a username, for example `nathan-pdf`.

### 2. Create a repository (a project folder on GitHub)
1. Click the **+** at the top right, then **New repository**.
2. **Repository name:** `aeco-pdf`
3. Choose **Public**. Public is needed for the free phone web app link, and nobody can change your code.
4. Leave everything else as it is and click **Create repository**.

### 3. Upload this folder
0. **First, one rename:** in File Explorer, rename the folder **`_github`** (inside this folder) to **`.github`** (with a dot at the start). It holds the build instructions for GitHub. Claude couldn't save it under that name directly.
1. On the new repository page, click the link **uploading an existing file**.
2. Open this folder (`Claude pdf viewer`) in File Explorer. Select **everything inside it** (Ctrl+A), including the `.github` folder, and drag it onto the GitHub page.
   - If you skip the rename, everything else still uploads but GitHub won't build anything.
   - If you can't see `.github`, turn on **View › Show › Hidden items** in File Explorer.
   - Don't drag a `node_modules` folder if you have one. It isn't needed.
3. Wait until the file list finishes uploading, then click **Commit changes**.

> **Check:** the repository should show a `.github` folder at the top of the file list. If it doesn't, upload the `.github` folder again on its own (drag the folder itself, not the files inside it). Without it nothing gets built. If it still won't appear, click **Add file › Create new file**, type the name `.github/workflows/build.yml` (the slashes create the folders), paste in the contents of `_github\workflows\build.yml` from this folder (open it with Notepad), and click **Commit changes**.

### 4. Switch on the phone web app (GitHub Pages)
1. In the repository, open **Settings**, then **Pages** in the left menu.
2. Under **Build and deployment › Source**, choose **GitHub Actions**.

### 5. Start the build
1. Open the **Actions** tab. If GitHub asks, click **I understand my workflows, go ahead and enable them**.
2. Click **Build** on the left, then **Run workflow › Run workflow**.
3. Wait about 10–15 minutes. Green ticks mean done:
   - **Web / phone app** ✓ — the app is live at `https://<your-username>.github.io/aeco-pdf/`
   - **Windows installer** ✓ — the installer is on the **Releases** page (right-hand side of the repository's main page)
   - **Android APK** — experimental (see Part 3)
   - **Tests** — checks the code; it doesn't affect the apps

> If something shows a red ✗, click it to see the log. You can copy the error back to Claude to fix it.

After this, every time you upload changed files the apps rebuild automatically.

---

## Part 2: Install on a Windows PC

1. Open your repository on GitHub, then **Releases** (right-hand side), then the newest **AECO PDF v…**.
2. Download **`AECO.PDF_…_x64-setup.exe`** and run it.
   - You'll probably see **"Windows protected your PC"**. That's because the app isn't code-signed (signing costs money). Click **More info › Run anyway**.
   - No administrator rights are needed. It installs just for you.
3. Start **AECO PDF** from the Start menu.
4. **Open PDFs with it by default (optional):** right-click any PDF, choose **Open with › Choose another app › AECO PDF**, and tick **Always**.

Send the same Releases link to friends and family.

> **On a work PC:** company IT policies sometimes block unsigned apps. If so, use the web version (Part 3) in Chrome or Edge. It works the same, and **Save** still writes back to the original file.

---

## Part 3: Install on phones and tablets

Open **`https://<your-username>.github.io/aeco-pdf/`** on the phone.

**iPhone / iPad (Safari):** tap **Share ⬆︎ › Add to Home Screen › Add**. It then opens full screen like an app and works offline.

**Android (Chrome):** tap **⋮ › Install app** (or **Add to Home screen**), or use the **Install app** button on the app's home screen.

On phones, **Open PDF** shows your Files app (iCloud Drive, Google Drive, Downloads…). **Save** opens the share sheet. Choose **Save to Files** on iPhone, or pick Drive / Downloads on Android. You can also send it by email or WhatsApp from there.

**Android APK (experimental):** In **Actions**, open the latest **Build** run and download **android-apk** under *Artifacts*. You need to be signed in to GitHub to download it. Unzip it and open the `.apk` on the phone, allowing "install unknown apps" when asked. The web app above is the more reliable option for now.

---

## Quick guide

| Do this | How |
|---|---|
| Open | **Open PDF…**, drag a PDF onto the window, or (Windows app) double-click a PDF |
| Pick a tool | Bottom toolbar. Small ▾ arrows show more tools |
| Highlight text | **Highlight** (H), then drag across the words. Strike-out (K) and Underline (U) are under ▾ |
| Type on the page | **Text** (X), then click and type. Double-click a text box later to edit it |
| Sticky note | **Note** (N), then click and type. Double-click (double-tap) the note later to read or edit it |
| Sign | **Sign** (S). Draw your signature the first time, then click where it goes |
| Change colour / size | Select the markup (V, then click it) and use the **Properties** panel (sliders icon, top right) |
| Undo | Ctrl+Z (top-right arrows) |
| Find | Ctrl+F (magnifier, top right) |
| Pages | Thumbnails icon, top right. Drag to reorder, **⋯** to rotate / delete / insert / extract |
| Save | Ctrl+S, or the disk icon by the file name. An orange dot means there are unsaved changes |
| Export for issue | ☰ menu › **Export Flattened PDF…** |
| Everything else | **Ctrl+K** opens a searchable list of every command |
| Your name | Shown as the author on markups. Change it on the home screen ("Signed in as…") |

**Good to know**

- Markups are saved as standard PDF annotations, so Acrobat and Bluebeam users see and can edit them. Things only this app understands (status history, Tool Chest name, custom columns, scales) travel inside the file too and come back when you reopen it here.
- Measurements need a scale: press **C** (Calibrate) and click two points of a known distance, or pick a ratio like 1:100.
- Text typed into text boxes is saved with a standard font. Characters outside Western European languages (for example Chinese) show correctly in this app but may appear as "?" in other PDF apps.
- Password-protected PDFs open for viewing, but markups can't be saved into them.

---

## Updating the app

Change or replace files in the repository on GitHub (**Add file › Upload files** and drop the new versions, then commit) and everything rebuilds by itself. To publish a new Windows release, raise the version number in `package.json` and `src-tauri/tauri.conf.json` (for example `0.8.0` to `0.8.1`). Otherwise the new installer replaces the files on the existing release.

---

## For developers

```bash
npm install
npm run dev            # web app on http://localhost:5173
npm test               # unit tests
npm run desktop:dev    # Windows app (needs Rust + the Tauri prerequisites)
```

- **Stack:** React 19 + Vite + TypeScript. PDF rendering uses pdf.js. Saving uses pdf-lib, which writes annotations with appearance streams. Document state is Yjs, and the desktop shell is Tauri 2.
- **Code map:**
  - `src/pdf/annots.ts` reads and writes the annotations.
  - `src/pdf/pages.ts` handles page operations.
  - `src/app/documentSession.ts` covers open, save and pages.
  - `src/shell/` is the UI.
  - `src-tauri/` is the desktop app.
  - `.github/workflows/build.yml` runs the builds.
- **Earlier phases:** [docs/DEVELOPER-NOTES.md](docs/DEVELOPER-NOTES.md) covers real-time collaboration (server in `/server`), AI symbol counting and room detection (`/services/vision`), hyperlinks and status workflow. Collaboration and AI are switched off in this build (`VITE_COLLAB_URL`, `VITE_VISION_URL` empty).
