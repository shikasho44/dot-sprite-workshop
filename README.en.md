# Dot Sprite Workshop

[日本語](README.md)

Create game sprites on Windows from a description in English or Japanese, convert artwork into transparent PNGs, and animate selected pixels. The [browser tools](https://fourthplace43.com/tools/dot-sprite-workshop/en/) also convert images and sprite sheets and animate PNGs without installing the Windows app.

## Install on Windows

1. Download the Windows ZIP from **Assets** on the [latest release](https://github.com/shikasho44/dot-sprite-workshop/releases/latest). Right-click the ZIP, choose **Extract All**, and pick a folder you can write to, such as Documents.
2. Open **Setup.cmd**. Setup provides Python if needed and chooses CPU or NVIDIA automatically. To override the choice, press **C** or **N** within 10 seconds.
3. When setup finishes, press **Enter** to launch. Next time, open **Start.cmd**. If your browser does not open, go to [the local Workshop](http://127.0.0.1:8765/). Keep the launch window open while working. Press **Ctrl+C** there to stop the server.

If Windows SmartScreen appears, verify that the ZIP is the release you intended to download before choosing **More info** and **Run anyway**. Before extraction, you can also check the source and select **Unblock** in the ZIP’s Properties if that option is available.

You need 64-bit Windows 10 or 11 and an internet connection for setup. The base models total about 1.2 GB, plus Python libraries and PyTorch. Allow at least 5 GB of free space for CPU or 10 GB for NVIDIA on each drive used by the app and Python. The environment lives in `%LOCALAPPDATA%\DotSpriteWorkshop\venv-v1`. Models and projects live in the app’s `data` folder. Translation, generation and transfers to the bundled Studio run locally after setup.

The interface follows your browser language on first launch. Choose **English** or **日本語** in the header to save your preference. Switching languages reloads the page, so save any unsaved work first. Setup and diagnostics use the Windows display language.

## Make your first sprite

Choose **From text**, enter a short description such as “gold key with a blue gem”, and select **Generate 4 candidates**. Use pixelart-50m for 32 × 32 sprites or UbaNova-16 for 16 × 16. **Compare both models** gives you four candidates per model from the same English prompt.

- **Japanese prompts** are translated locally. Common game words come from a built-in glossary. Edit the English prompt above the candidates and choose **Regenerate with this translation** if a detail was lost.
- **Set a seed** to reuse the same starting number. Leave it blank for a new seed each time. On a pixelart-50m candidate, choose **Make variations** to explore similar results.
- **Batch generate** accepts up to 30 subjects, one per line. Add an optional shared description, then select the candidates to export.
- **From an image** works best with transparent PNGs or plain backgrounds. Choose **Create converted sample** to keep the original shape and colors. Adjust size, padding, palette and outline under **Finish**. If white details disappear, set the background to **Remove outside only**. Try 48 or 64 px to preserve faces and small patterns.
- **Save scale** enlarges each pixel without blurring it. Use **Save PNG**, **Save all as ZIP** or **Save as one sheet**. Studio always receives the original resolution.

## Animate and edit

Choose **Animate a selection** on a candidate or **Animate a PNG** for a still PNG up to 128 × 128 px and 256 KB. Paint the area that should move, including space around it. You can also move with the arrow keys and select with Space. Pick one of eight effects (ripple, fire, wind, sparkle, glow, float, breathe and shake), adjust the strength, frame count and speed, and preview the loop. Save a GIF, APNG, sprite sheet or ZIP.

Use **Send to Studio** for a single sprite or **Open frames in Studio** to transfer an animation and its frame rate. In the bundled Pixel Motion Studio, choose **Send selected frame to Dot Sprite Workshop** to bring a frame back as an image input. Use the Studio opened from Workshop for these transfers.

## Convert a sprite sheet

Open **Convert a sprite sheet**, select a PNG, JPEG or WebP and enter the rows, columns, output size and padding. Leave space between sprites on a transparent or solid background. Use **Check the source and grid lines** if the grid cuts across a sprite.

- Pick **Per sprite** or **One palette for the sheet**. A shared palette of 24–32 colors helps retain less common colors. You can also choose a preset or load a .hex, .gpl, .txt or PNG palette.
- For enlarged pixel art, choose **Recover the original dots (pixel art)**. If the converter cannot detect a grid, it uses smooth resampling.
- Select **Convert sheet**, then choose **Save PNGs as ZIP** or **Save as one sheet**. ZIP filenames start at `sprite-01-01.png` and follow the original row and column numbers. Empty cells are skipped. The combined PNG keeps the sheet layout.

## Projects and backups

Choose a project or create one under **Projects**. Workshop saves generated candidates with their prompt, translation, seed and source image. Under **Saved work**, choose **Reopen candidates** to use the exact PNGs again. **Reuse prompt** starts a new generation.

Studio transfers save the frames and frame rate. Choose **Reopen in Studio** or **Open animation selection** to resume. In Studio, **Save Studio work** records the frame order, selected frame, frame rate and settings. Save or export changes in the pixel editor before leaving it.

Close the app before copying `data`, which includes `projects.sqlite3` and the downloaded models. To move to another PC, copy this folder to the new installation and run setup there to rebuild Python. The first launch of v0.7.0 moves the history to a new format and keeps the previous file as `data/projects.sqlite3.before-v0.7.0`.

## Optional AI redrawing

After NVIDIA setup, run **Setup-Image-Editing.cmd** and restart the app. It installs the inference tools and FLUX.2 Klein 4B weights (about 8.3 GB). Allow at least 15 GB of extra disk space. This feature was tested on an RTX 5080 with 16 GB of VRAM. Other configurations may vary. Choose **From an image**, describe a change such as “make it gold”, and choose **Generate sample and 4 candidates**.

## Troubleshooting

Run **Diagnose.cmd** to check Python, packages, graphics hardware, disk space and models offline. Even without a working Python installation, it can check the GPU, free space and file presence. SHA-256 verification requires Python. Press **R** to repair base models or **I** for optional editing models. Repair restores only missing or mismatched files and reuses verified downloads.

| Problem | What to try |
| --- | --- |
| Setup stops | Check the failed step and `setup-log.txt`. Extract the full ZIP outside Program Files, then rerun **Setup.cmd**. |
| Python is missing | Run **Setup.cmd**. It installs Python under `%LOCALAPPDATA%\DotSpriteWorkshop\python-3.12.10`. For manual setup, install [64-bit Python 3.12.10](https://www.python.org/downloads/release/python-31210/#files) with the Python launcher. |
| A model is unavailable | Repair it in **Diagnose.cmd**. If only translation is missing, English prompts still work. Retry interrupted downloads with the same repair option. |
| CUDA won’t start | Check CUDA 13 support on your GPU and driver. Automatic setup falls back to CPU. Explicit `Setup.cmd cuda` stops on failure. |
| PyTorch reports a DLL error | Check the [Microsoft Visual C++ Redistributable for x64](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist). |
| The first generation is slow | Models load on first use. Try the smaller UbaNova-16 model on CPU. |
| Only conversion is available | AI redrawing requires the optional NVIDIA setup and a restart. |

## Optional MCP integration

Use the Workshop environment’s `%LOCALAPPDATA%\DotSpriteWorkshop\venv-v1\Scripts\python.exe` to run `-m pip install -r requirements-mcp.txt` from the app folder. Start Workshop, then configure your MCP client to launch `mcp_server.py` with the same Python executable over stdio. Both `generate_sprites` and `edit_sprite` return PNGs. Image editing requires the optional setup.

See [NOTICE.md](NOTICE.md) for sources and license information.
