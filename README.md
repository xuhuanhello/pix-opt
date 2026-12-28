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

1. **导入** PNG 或 JPEG，可多选。自动采样优先识别完整的整数重复块，再对高色数或软边图检测格线。已有像素稿可选“保留原格”。插画可指定尺寸，按比例居中留透明边。白底图可试“边缘去底”。
2. **定风格**。机甲预设使用 14 色，黑色外缘、深灰金属和深棕装甲。冷灰内线预设保留 `#17171D`。新类别选择“从图片提色”，调整、锁色、保存类别预设，再给同类使用。支持 JSON 预设、每行一个色值的 HEX 和 GIMP GPL。
3. **核对结构**。左侧工具可取色、补线、擦除、对相连同色做填充或清除、标记保护。Ctrl+Z 撤销，Ctrl+Shift+Z 重做。点击疑点定位。检查页单列可见色、半透明、外缘缺黑、纯黑实心块和孤点。参考图同尺寸时，单独统计透明范围差异和重叠区 RGB 差异。
4. **导出副本**。输出 PNG 和同名 JSON 报告，重名自动编号。报告含源文件名、输入输出哈希、预设、单图修正、疑点坐标和指标。批量按钮按当前结果锁定的色卡逐张处理，跳过单图笔触。切换原图、尺寸或预设前请先保存所需结果。刷新可重新连接仍在运行的任务，撤销栈存在页面内存，服务退出后预览会失效。

### 对比与缩放

- **滑动对比**。顶部蓝色标明对照图，金色标明导出结果。点中间的双箭头可交换左右位置，导出目标不变。可单看任一层。拖动分隔线，双击居中。分隔线获得焦点后，用左右键微调，Shift 加速，Enter 居中。
- **并排查看**。在“模型”页点击双图预览。两边同步缩放和平移，可以换对照图、换结果、交换左右。点“在画布中对比”带回当前组合。未配置提供商时也能对比本地稿与原图或参考图。
- **缩放**。按钮与滚轮在 1× 至 40× 间逐级缩放。点“适应窗口”可按空余空间显示整张图，包括低于 1× 的预览。按住空格拖动画布。对比时选画笔会切换至可编辑的本地结果，模型结果只读。
- **查看透明区域**。点击当前底色色样，在棋盘格、浅色和深色之间选择。网格只在 4× 及以上显示，低于 4× 时点击开启会放大到 4×。底色、网格和分隔线都不会写入 PNG。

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
| `show_editor`、`open_workbench` | 打开工作台，可给出 `input` 与 `reference` 的绝对路径。浏览器入口可复用原任务 |
| `analyze`、`preview` | 获取任务与版本。对既有任务传入 `session`、`revision`、`settings` 增量修改。明确需要模型看图时可给预览传 `includeImage: true` |
| `save_preset`、`export_png` | 传入任务、版本、输出 `directory` 绝对路径。过期版本拒绝导出 |
| `batch` | 传入输入与输出目录及固定色卡。单任务依次处理 |

## 可选模型对比

从顶栏 **设置** 或 **模型 → 添加提供商** 进入。填写显示名称，选择接口协议，输入基础地址或完整端点，核对请求地址。选择鉴权方式，填写模型 ID 或点击“读取模型”从指定服务查询，再“保存并选用”。每个配置对应一个模型，同一服务可添加多份配置。请确认模型能接收图片并返回图片。

配置保存在 `~/.pix-opt/providers.json`，兼容原有 [示例配置](plugins/pix-opt/providers.example.json)。支持 HTTPS 或本机 HTTP，地址不得含凭证、查询参数或片段。只添加信任的服务。默认不联系外部模型，保存配置不会发送图片。“读取模型”向同一服务发送带鉴权的列表请求。

密钥默认仅保留在当前服务进程。Windows 可以选当前用户加密保存，密文存放于配置目录的 `keys` 下。跨进程使用或自动化可选环境变量 `PIX_OPT_*_KEY`，设置后重启服务。更换协议或地址时需重新指定凭据。不要把密钥放到仓库或提示词里。

| 配置类型 | 请求和返回 |
| --- | --- |
| `openai` | [图像编辑格式](https://developers.openai.com/api/reference/resources/images/methods/edit/)，multipart 发送 image、prompt、model、n，读取 data[0].b64_json |
| `openrouter` | [OpenRouter Images](https://openrouter.ai/docs/guides/overview/multimodal/image-generation)，使用支持 input_references 的模型，读取 data[0].b64_json |
| `chat` | 支持图像输出的 Chat Completions 兼容接口，读取 choices[0].message.images[0].image_url.url 中的 base64 图片 |
| `gemini` | [Gemini generateContent](https://ai.google.dev/api/generate-content)，完整端点使用 `/models/{model}:generateContent`，通过 inlineData 交换图片 |
| `a1111` | [Stable Diffusion WebUI API](https://github.com/AUTOMATIC1111/stable-diffusion-webui/wiki/API)，启用 API 后向 /sdapi/v1/img2img 发送 init_images 和 denoising_strength，读取 images[0] |

在“模型”里选择配置，输入提示词，核对地址再确认发送。每次只发当前原图的重新编码副本、提示词与模型参数。每个任务最多保留五次对比。返回图片用本地结果的尺寸与同一色卡再处理。可从缩略图列表或画布顶部切换结果、与本地稿或其他版本对比、单独导出。换参考图会保留结果。切换原图或更改本地处理会清空模型结果。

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

源码位于 [src](src)，[构建脚本](scripts/build.mjs) 生成可分发的插件目录。修改后同时提交构建产物。测试覆盖像素规则、CLI、MCP 会话同步、回环服务、缩放与图层选择和五种接口的本地模拟。测试不消耗真实模型额度。

提供商、地址、认证和模型选择控件改编自 [AI Selector](https://github.com/tombcato/ai-selector/tree/206f90fb4cdfff17b540d7c978921f4abb35796f/packages/react/src)，保留 [MIT 许可](plugins/pix-opt/licenses/ai-selector-MIT.txt)。网格和采样使用 [Xprite](https://www.npmjs.com/package/@xprite/pixelate)。另见 [第三方许可](plugins/pix-opt/THIRD_PARTY.txt)、[算法声明](plugins/pix-opt/NOTICE.md) 和 [字体许可](plugins/pix-opt/OFL.txt)。
