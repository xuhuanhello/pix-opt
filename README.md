# Pix Opt

把生成的角色和怪物整理成可复用的像素素材。这个仓库是 Codex 插件市场 **Pixel Tools**，首个插件为 **Pix Opt**。本地处理无需图像模型、显卡或 API 密钥。插件已打包运行时依赖和网格检测 WASM。

## 团队安装

本机需有 Node.js 22.14 或更高版本、Git 和支持插件市场的 Codex。在安装 Codex 的环境里执行以下命令。

```sh
codex plugin marketplace add xuhuanhello/pix-opt
codex plugin add pix-opt@pixel-tools
```

重新打开会话，选择 Pix Opt，或直接告诉 Codex。

> 在右侧打开 Pix Opt。用机甲预设整理当前目录里的 robot.png，对照 approved.png。保留眼灯，先给我预览。

插件通过本机 stdio MCP 提供编辑器。支持 MCP Apps 的宿主可从会话入口打开。若宿主未展示侧栏，Skill 会引导 Codex 用 `open_workbench` 和内置浏览器右侧面板打开同一任务。也可以在克隆的仓库里运行以下命令。

```sh
node plugins/pix-opt/dist/cli.mjs serve robot.png --reference approved.png
```

在本机打开终端打印的临时地址。地址包含随机访问凭据，请勿分享。服务只监听 127.0.0.1。保持该进程运行，编辑结束可用 Ctrl+C 停止。

更新市场用 `codex plugin marketplace upgrade pixel-tools`。通过 `codex plugin list` 检查版本。需要固定版本时可检出对应标签，在该目录直接运行 CLI。卸载用 `codex plugin remove pix-opt@pixel-tools`，再按需执行 `codex plugin marketplace remove pixel-tools`。

## 工作台

工作台是一张可以无限拖动的画布。每张图片、每一步处理都是一个节点，结果直接显示在节点上，连线表示图从哪里来。

1. **导入**。拖入、粘贴或选择 PNG / JPEG，可多选。每张图会自动接上一个“像素整理”节点，马上看到结果。没有图可以点“用示例试试”。
2. **调整**。点“像素整理”节点，旁边出现预设、像素网格、颜色、描边与杂点。机甲预设使用 14 色，冷灰内线预设保留 `#17171D`，新类别选“从图片提色”。可以导入 JSON 预设、每行一个色值的 HEX 和 GIMP GPL，也可以把当前设置存成预设，之后在同一个下拉框里选用。
3. **修像素**。双击节点进入。有画笔、橡皮、填充、清块、取色和保护，颜色在下方选，按住“按住看原图”随时对照。有疑点时用顶部的箭头逐个跳过去看。
4. **导出**。选中的节点导出选中的，没选就导出全部。输出 PNG 和同名 JSON 报告，重名自动编号。报告含源文件名、输入输出哈希、预设、单图修正、疑点坐标和指标。

### 节点

| 节点 | 作用 |
| --- | --- |
| 图片 | 导入的原图或参考图。“换一张图片”会让后面接的步骤全部重算 |
| 像素整理 | 对齐网格、限色、描边、去杂点。可以接图片、模型结果或另一次整理的结果 |
| 模型重画 | 把接入的图和提示词发给图像模型。每个节点最多留 5 张结果，在节点下方翻看 |
| 对比 | 接两张图，拖滑杆看差别。尺寸相同时统计轮廓差和异色格数 |

- **接下一步**。从节点右边的圆点拖线到另一个节点。松在空白处会弹出可选的下一步。选中节点后，上方工具条也有常用的下一步。
- **互不覆盖**。改一个节点只影响接在它后面的节点。同一张图可以接几个“像素整理”试不同设置，也可以同时保留本地结果和模型结果。
- **批量统一风格**。调好一张后，在“更多”里选“套用到其他图片”，其余图片会用同一套设置和锁定的色卡整理。确认后一起导出。
- **撤销**。新增、删除、连线、参数和笔触都能撤销。撤销记录在页面内存里，刷新后清空。画布本身由服务保存，刷新后还在，服务退出后失效。

### 操作

拖空白处移动画布，滚轮缩放，触控板双指滑动平移、捏合缩放。双击空白处添加节点，Shift 点选或框选多个节点，F 查看选中的或全部节点。完整列表见左下角的问号。

透明处的底色点左下角的棋盘格切换，不会写入 PNG。Codex 修改同一张画布时，页面会自动更新，双方改动不同的参数时都会保留。

### 处理边界

- 每张色卡最多 20 个可见颜色，描边和锁定色计入，透明不计。二值 Alpha，不使用抖动。色卡锁定该色的可用性，局部保护优先保留当前网格上的细节，超出色卡的颜色仍需要映射。
- 目标是每个结构面 1–3 阶，以连通性、明度和色相估计材质。四邻域接触透明区的可见像素为外缘，描边落在主体内。针对有暗色衬底的重复外圈提供去重开关。接缝依材质、邻接方向和线宽估算。大片阴影、纹章和重叠零件需要美术复核。纯黑块和异色候选是检查线索。
- 四邻域找色块，再查八邻域的斜接和邻色票数。自动清理仅限高置信的单格异色。小色块、高光和斜线留作复核。最多返回 250 个位置。
- 在不透明白底上启用“边缘去底”，也会检查深色轮廓围住的狭长白色空隙。如误删白色部件，用保护工具在该区域点一下，重新处理会保留整块。
- 单图最多 16 MiB，约 800 万像素。指定尺寸为 1–2048 格。输入应为静态图。自动模式找不到可靠网格时，大图暂按长边 256 格预览，报告会注明。透明图更适合作为母稿。

## CLI 与 Codex 工具

在仓库根目录运行。也可从已安装的插件目录使用 `node dist/cli.mjs`。

```sh
node plugins/pix-opt/dist/cli.mjs --help
node plugins/pix-opt/dist/cli.mjs analyze robot.png --json
node plugins/pix-opt/dist/cli.mjs preview robot.png --size 128x192 --preset auto --colors 16 --out ./preview
node plugins/pix-opt/dist/cli.mjs preset robot.png --name robots --colors 16 --out ./presets
node plugins/pix-opt/dist/cli.mjs export robot.png --preset ./presets/robots.pix.json --out ./out --json
node plugins/pix-opt/dist/cli.mjs batch ./input --preset ./presets/robots.pix.json --out ./out --json
```

`analyze` 和无 `--out` 的 `preview` 仅读取。批处理仅扫描输入目录这一层，输出目录需独立。部分失败返回码 2。可用 `--edits` 读取先前报告的单图修正，或传入 `[{"op":"protect","x":13,"y":7}]` 形式的 JSON 文件。坐标从处理后画布左上角的 0 开始。

| MCP 工具 | 用法 |
| --- | --- |
| `show_editor`、`open_workbench` | 打开工作台，可给出 `input` 与 `reference` 的绝对路径。已有画布会在旁边新增一组节点，不替换原来的图。浏览器入口可复用原任务 |
| `analyze`、`preview` | 获取任务与版本，操作的是当前选中的“像素整理”节点，`canvas` 列出全部节点。对既有任务传入 `session`、`revision`、`settings` 增量修改。明确需要模型看图时可给预览传 `includeImage: true` |
| `save_preset`、`export_png` | 传入任务、版本、输出 `directory` 绝对路径。过期版本拒绝导出 |
| `batch` | 传入输入与输出目录及固定色卡。单任务依次处理 |

## 可选模型对比

点右上角 **模型服务**，或选中“模型重画”节点后点 **添加模型服务**。填写显示名称，选择接口协议，输入基础地址或完整端点，核对请求地址。选择鉴权方式，填写模型 ID 或点击“读取模型”从指定服务查询，再“保存并选用”。每个配置对应一个模型，同一服务可添加多份配置。请确认模型能接收图片并返回图片。

配置保存在 `~/.pix-opt/providers.json`，兼容原有 [示例配置](plugins/pix-opt/providers.example.json)。支持 HTTPS 或本机 HTTP，地址不得含凭证、查询参数或片段。只添加信任的服务。默认不联系外部模型，保存配置不会发送图片。“读取模型”向同一服务发送带鉴权的列表请求。

密钥默认仅保留在当前服务进程。Windows 可以选当前用户加密保存，密文存放于配置目录的 `keys` 下。跨进程使用或自动化可选环境变量 `PIX_OPT_*_KEY`，设置后重启服务。更换协议或地址时需重新指定凭据。不要把密钥放到仓库或提示词里。

| 配置类型 | 请求和返回 |
| --- | --- |
| `openai` | [图像编辑格式](https://developers.openai.com/api/reference/resources/images/methods/edit/)，multipart 发送 image、prompt、model、n，读取 data[0].b64_json |
| `openrouter` | [OpenRouter Images](https://openrouter.ai/docs/guides/overview/multimodal/image-generation)，使用支持 input_references 的模型，读取 data[0].b64_json |
| `chat` | 支持图像输出的 Chat Completions 兼容接口，读取 choices[0].message.images[0].image_url.url 中的 base64 图片 |
| `gemini` | [Gemini generateContent](https://ai.google.dev/api/generate-content)，完整端点使用 `/models/{model}:generateContent`，通过 inlineData 交换图片 |
| `a1111` | [Stable Diffusion WebUI API](https://github.com/AUTOMATIC1111/stable-diffusion-webui/wiki/API)，启用 API 后向 /sdapi/v1/img2img 发送 init_images 和 denoising_strength，读取 images[0] |

选中图片或“像素整理”节点，选择模型重画。在新节点里选服务、写提示词，点生成，核对地址后确认发送。每次只发接入图片的重新编码副本、提示词与模型参数。从“像素整理”节点发起时，后面会自动接上一个相同尺寸和色卡的整理节点，方便与本地稿对比。改动本地处理不会清掉模型结果，误删节点可以撤销找回。

```sh
node plugins/pix-opt/dist/cli.mjs providers
node plugins/pix-opt/dist/cli.mjs compare robot.png --provider local-sd --prompt "Keep the silhouette and simplify shading" --allow-upload --out ./compare
```

只有在确认图片可以发送且接受服务商可能产生的费用后才使用 `--allow-upload`。服务不重试生成请求，不跟随重定向，不下载模型返回的外链。超时不保证上游停止计费。本地处理不产生额外图像 API 费用。Codex 对话及外部供应商另计。让 Codex 查看图片或输出报告时，遵循当前工作区的数据规则。

`PIX_OPT_OUTPUT` 可改写默认导出目录 `~/PixOpt/Exports`，`PIX_OPT_HOME` 可改写配置目录 `~/.pix-opt`。类别预设存放在配置目录的 `presets` 中。团队可单独共享预设 JSON。

## 开发和验证

```sh
npm ci
npm test
```

源码位于 [src](src)，[构建脚本](scripts/build.mjs) 生成可分发的插件目录。修改后同时提交构建产物。测试覆盖像素规则、画布节点图、CLI、MCP 会话同步、回环服务、缩放和五种接口的本地模拟。测试不消耗真实模型额度。

画布的交互方式参考了 [infinite-canvas](https://github.com/basketikun/infinite-canvas) 和 [ComfyUI](https://github.com/comfyanonymous/ComfyUI)，代码为本仓库自行编写。服务、地址、认证和模型选择控件改编自 [AI Selector](https://github.com/tombcato/ai-selector/tree/206f90fb4cdfff17b540d7c978921f4abb35796f/packages/react/src)，保留 [MIT 许可](plugins/pix-opt/licenses/ai-selector-MIT.txt)。网格和采样使用 [Xprite](https://www.npmjs.com/package/@xprite/pixelate)。另见 [第三方许可](plugins/pix-opt/THIRD_PARTY.txt)、[算法声明](plugins/pix-opt/NOTICE.md) 和 [字体许可](plugins/pix-opt/OFL.txt)。
