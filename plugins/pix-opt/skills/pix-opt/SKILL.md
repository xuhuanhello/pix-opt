---
name: pix-opt
description: "Use Pix Opt for 像素画、机甲、角色 sprite 的网格恢复、限色、预设、描边、去噪、模型对比和批量导出。打开 Pix Opt 时在会话右侧展示像素工作台。"
---

# Pix Opt

- For interactive work call show_editor (provide an absolute input path if known). Prefer the native thread panel. If unavailable or the user wants a right-side browser, call open_workbench with the same session and use open_in_codex with placement right and the returned localhost browser URL. Do not publish this URL.
- Use analyze or preview for headless work. Reuse session and revision from the app context. Pass only requested overrides in settings. Use original filenames. Compare at 1× and integer zoom. Default mech palette has 14 colors. For a new style pass palette: [] then save the inspected palette. Use grid: original on finished native art. Do not count transparent pixels. Flag uncertain details.
- Use export_png for an explicit output request. Specify an absolute output directory. Batch processes one folder nonrecursively. Preserve originals. Report paths, warnings and failures. Save category presets separately from per-image edits.
- Model comparisons send an image to a configured service and can incur fees. Use the editor's explicit confirmation. Never reveal keys, infer upload permission or retry a billed job automatically.
- CLI fallback from the installed plugin root (two levels above this skill folder): node dist/cli.mjs --help. Start serve in a separate session and keep it alive while editing. Node 22.14+ required.
