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

直接运行 `node plugins/pix-opt/dist/cli.mjs serve` 或让 Codex 空参打开 Pix Opt，首页是“我的流程”。可以从图片开始、新建空白流程、搜索、重命名、复制或归档。归档可恢复。指定图片启动时直达画布，点左上角“我的流程”保存并返回首页。在画布上点流程名称可以直接改名。

每个流程一张画布，独立保留连线、排布、设置、笔触、原图与模型回图。打开时按本机引擎重算整理节点，直接读取已生成的模型图片，不再调用服务商。存档位于 `~/.pixopt/flows`，包括本地明文素材和提示词。复制流程共用不可变图片文件，编辑互不影响。备份时请保留整个目录。

1. **导入**。拖入、粘贴或选择 PNG / JPEG，可多选。每张图会自动接上一个“像素整理”节点，马上看到结果。没有图可以点“用示例试试”。
2. **调整**。点“像素整理”节点，在“整理风格”中选用途。保留人物原来的主色就选“从图片提色”，统一黄黑装甲用“机甲”14 色，需要 `#17171D` 深灰接缝用“冷灰内线”16 色。点“预览整理前后”可直接对照输入和结果。也可以导入 JSON 预设、HEX 或 GIMP GPL，保存后可从“已保存的预设”选用。
3. **查看详情**。双击图片或对比图，滚轮缩放，拖动平移。网格默认从 4× 显示，2× 起可手动开关。低于 2× 时点“显示网格”会放大到 2× 并打开。鼠标悬停显示从零开始的源图坐标和色值。关闭详情会回到原来的画布位置。
4. **修像素**。选中整理节点后按 Enter 或点“修像素”，也能从整理结果的详情进入。“标出”模式下可用顶部箭头逐个查看建议，金框标记位置，顶部显示建议色。用画笔、橡皮、填充、清块、取色和保护修整图片。缩小或按住看原图时会暂时隐藏网格，恢复后沿用刚才的开关状态。
5. **导出**。选中的节点导出选中的，没选就导出全部。“像素整理”和“像素化”输出 PNG 和同名 JSON 报告，图片和“模型重画”只输出 PNG，重名自动编号。“模型重画”导出当前显示的那张，保持模型回图的尺寸。后面已经接了整理或像素化的，导出全部时不重复带上，选中它即可单独导出。原图断开或删掉后，模型画好的结果仍可导出，文件名改用服务名。报告含源文件名、输入输出哈希、预设、单图修正、建议坐标和指标。

有改动时，流程和笔触默认每 60 秒自动保存。按 Ctrl / ⌘ + S 可立即保存。在“设置 → 通用设置”修改间隔，设为 0 关闭定时保存。退出修像素时可选“保存”“不保存”或“继续编辑”。关闭标签页或刷新时由[浏览器提示](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event)，需要保存请先留下并手动保存。导出 PNG 是单独的操作。

### 节点

| 节点 | 作用 |
| --- | --- |
| 图片 | 导入的原图或参考图。“换一张图片”会让后面接的步骤全部重算 |
| 像素化 | 将参考图或模型回图转换为指定像素尺寸的 PNG。选择本地处理或按提示词调用模型，可独立调整成图尺寸与颜色上限 |
| 像素整理 | 对齐网格、限色、描边、去杂点。可以接图片、模型结果或另一次整理的结果 |
| 模型重画 | 把接入的图和提示词发给图像模型。每个节点最多留 5 张结果，在节点下方翻看，可直接导出当前这张 |
| 对比 | 接两张图，拖滑杆看差别。尺寸相同时统计轮廓差和异色格数 |

- **接下一步**。从节点右边的圆点拖线到另一个节点。松在空白处会弹出可选的下一步。选中节点后，上方工具条也有常用的下一步。
- **互不覆盖**。改一个节点只影响接在它后面的节点。同一张图可以接几个“像素整理”试不同设置，也可以同时保留本地结果和模型结果。
- **对比两种效果**。按住 Shift 选中两个结果，点“对比这两张”。双击图面或选节点后点“放大对比”，两图会同步缩放和平移，拖动分隔线切换左右，双击线回到正中。尺寸不同时各图等比居中，网格和悬停坐标分别对应各自原图。检查同一格前先核对两侧尺寸、文件名和预设。
- **批量统一风格**。调好一张后，在“更多”里选“套用到其他图片”，其余图片会用同一套设置和锁定的色卡整理。确认后一起导出。
- **撤销**。新增、删除、连线、参数和笔触都能撤销。刷新页面或切换流程会清空撤销记录。已保存的流程可跨服务重启恢复。

### 操作

拖空白处移动画布，滚轮缩放，触控板双指滑动平移、捏合缩放。双击空白处添加节点，Shift 点选或框选多个节点，F 查看选中的或全部节点。完整列表见左下角的问号。

透明处的底色点左下角的棋盘格切换，不会写入 PNG。Codex 修改同一张画布时，页面会自动更新，双方改动不同的参数时都会保留。

### 处理边界

- 每张色卡最多 20 个可见颜色，描边和锁定色计入，透明不计。二值 Alpha，不使用抖动。色卡锁定该色的可用性，局部保护优先保留当前网格上的细节，超出色卡的颜色仍需要映射。
- 目标是每个结构面 1–3 阶，以连通性、明度和色相估计材质。四邻域接触透明区的可见像素为外缘，描边落在主体内。针对有暗色衬底的重复外圈提供去重开关。接缝依材质、邻接方向和线宽估算。大片阴影、纹章和重叠零件需要美术复核。纯黑块和异色候选是检查线索。
- “机甲精修”用 14 色机甲色卡收细暗线、保留宽阴影、按周围装甲配色整理凹槽。适用于原生像素或已经恢复网格的硬表面角色。接缝可选择随材质或纯黑。切换内置风格保留当前尺寸和去底设置。深色线细化参考 [scikit-image 的 Zhang–Suen 实现](https://github.com/scikit-image/scikit-image/blob/v0.25.2/skimage/morphology/_skeletonize_various_cy.pyx)，附 [BSD 许可](plugins/pix-opt/licenses/scikit-image-BSD.txt)。
- “标出”会在内存中试跑清理，按八邻域合并原色和目标色都相同的相邻改动。报告 `candidates` 统计实际建议数，`spots` 最多列出 250 处，`color` 为当前色，`change` 为建议色。“清理”应用后不再列为待处理，`replaced` 只计异色替换，精修过程见 `steps`。“孤立色点”单独统计周围八格都没有同色邻居的可见格，刻意的高光也可能计入。
- 生成大图没有稳定格线时，自动模式先按长边 256 格预览。已有角色尺寸规范时，请指定画布大小。机甲精修在“标出”或“清理”模式下缩小超过 128 色的原图时，使用 Crisp 采样去除边缘杂色。原生网格和其他预设保留原来的采样方式。
- “机甲精修”还会检查纯色面里的异色小块。使用完整机甲色卡和随材质接缝时，会进一步合并多余的过渡色、修平直边毛刺、收细暖色装甲接缝。先用“标出”复核，再用“清理”应用，具体数量见报告 `steps`。需要保留的徽记、灯点可点选保护。针对单张图的精调可以接一个新整理节点，保留原格和描边、关闭去杂点和合并双层描边，再用“修像素”落笔。只复用上游预设，避免把坐标笔触带到别的图。
- 在不透明白底上启用“边缘去底”，也会检查深色轮廓围住的狭长白色空隙。如误删白色部件，用保护工具在该区域点一下，重新处理会保留整块。
- 单图最多 16 MiB，约 800 万像素。指定尺寸为 1–2048 格。输入应为静态图。自动模式找不到可靠网格时，大图暂按长边 256 格预览，报告会注明。透明图更适合作为母稿。

## 我的节点

在画布底部点 **我的节点**。空白处右键、拖线松开、节点的「更多」里也能进入。选中图片再打开会带入当前输入。可搜索名称或 ID。

| 内置示例 | 使用方法 |
| --- | --- |
| [青鳞限色](plugins/pix-opt/nodes/tidal-local) | 添加一个本地像素化节点，按 307 × 500、青鳞 16 色整理 |
| [青鳞精修](plugins/pix-opt/nodes/tidal-eyes) | 填入 Nano Banana 3、1K、1 张和精修提示词。选中后可改，确认才发图。缺少匹配服务时可另选服务或切换到本地 |
| [异色检查](plugins/pix-opt/nodes/cross-hue) | 选一张图，运行后点击坐标看网格。「灰色与暖色」按四邻域分组，「多色角色」按八邻域分组。候选也可能是高光或图案，脚本不会改图 |
| [局部采纳](plugins/pix-opt/nodes/adopt-region) | 选同尺寸底图和候选图，在底图刷选要替换的像素。可以切换候选预览、放大、橡皮擦和清空选区。锁定轮廓时保留底图透明度和外缘。生成独立图片后选中即可导出 PNG |

### 制作与分享

在像素整理、像素化或模型重画的「更多」里选 **存为我的节点**。模板会保存本地规则、固定色卡、模型偏好和提示词。未固定色卡的节点仍会从新输入提色。模板不带原图、回图、连线、笔触、服务地址或密钥。分享前检查提示词是否含私有信息。

插件内置目录是 [nodes](plugins/pix-opt/nodes)。团队自制节点放在 `~/.pixopt/nodes/<id>/`，设置了 `PIX_OPT_HOME` 时用其下的 `nodes/`。复制整个文件夹，点 **刷新** 即可。也可用下面的 CLI 校验和安装。安装不会覆盖已有 ID。模板添加时展开为普通节点，修改或删除模板不会更新已有流程。相同 ID 的新版本请先备份旧文件夹到扫描目录外，再安装。

让 Codex 使用 [pix-opt-node-author](plugins/pix-opt/skills/pix-opt-node-author/SKILL.md) 制作新节点。例如“把当前整理参数和色卡做成团队模板，去除这个角色的专用描述”。模板包由 `node.json` 和按需附带的 `prompt.md`、`palette.hex` 组成。每行一个 #RRGGBB，描边与锁色共用 20 个名额。

### Python 算法

只在明确允许运行时启动脚本。**脚本拥有本机用户权限，只运行你信任的代码。** 需要 Python 3，内置两个示例还需要 Pillow。可用 `PIX_OPT_PYTHON` 指定解释器路径，默认优先用 Codex 随附的 Python，其次找 Windows 的 python 或其他平台的 python3。可在指定解释器的虚拟环境中安装依赖。

包中放 `node.json` 和单文件 `run.py`。清单指定 `base: "python"`、一至两个输入名称、是否用 `mask` 和结果类型。可用 `fields` 定义 number、boolean、select 参数。脚本在临时目录运行，标准输入是 JSON，含 `inputs` PNG 绝对路径数组、参数 `params`、可选透明度选区图 `mask` 和结果路径 `output`。image 模式写入结果 PNG。spots 模式向标准输出写入 JSON，例如 `{"spots":[{"x":2,"y":4,"label":"异色","size":1,"color":"#FF3311"}]}`。左上角为 (0,0)。单次上限 60 秒，最多 20,000 个坐标。报错写到标准错误。

运行脚本生成的图片是当次快照，可保存进流程并继续连线。修改上游后要手动重新运行。检查列表只显示在当前窗口。团队成员复用算法时需要相同的脚本和环境，查看已生成图片无需脚本。

```sh
node plugins/pix-opt/dist/cli.mjs nodes list --json
node plugins/pix-opt/dist/cli.mjs nodes check ./team/monster
node plugins/pix-opt/dist/cli.mjs nodes install ./team/monster
node plugins/pix-opt/dist/cli.mjs nodes save --session-file live.local.json --revision 3 --node auto --id my-style --name 我的风格
node plugins/pix-opt/dist/cli.mjs nodes run --id cross-hue --input sprite.png --allow-script
node plugins/pix-opt/dist/cli.mjs nodes run --id adopt-region --input base.png --reference candidate.png --mask mask.png --out ./review --allow-script
```

MCP 工具 `nodes` 接收 `action: "list"` 或 `action: "check"` 和可选的 `id`。CLI 和 MCP 的 `canvas` 共用操作数组，例如 `[{"op":"addTemplate","template":"tidal-local","id":"result","input":"src"}]`。可传 `provider` 选择本机服务，像素化模板传空字符串可明确改用本地。返回 `templates` 记录本次插入的 ID 和模板版本。此操作不会执行脚本或调用模型。

## CLI 与 Codex 工具

在仓库根目录运行。也可从已安装的插件目录使用 `node dist/cli.mjs`。

```sh
node plugins/pix-opt/dist/cli.mjs --help
node plugins/pix-opt/dist/cli.mjs analyze robot.png --json
node plugins/pix-opt/dist/cli.mjs preview robot.png --preset refine --reference approved.png --out ./preview
node plugins/pix-opt/dist/cli.mjs inspect robot.png --at 50,30 --span 36 --zoom 12 --out ./review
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
| `flows` | 用 `session` 和 `action: list` 读流程。写操作带 `revision`，支持 new、open、save、home、rename、copy、archive、restore |
| `canvas` | 只给 `session` 可读节点、连线和指标。带 `revision` 与 `ops` 批量改图，失败不提交部分连线。创建模型节点不会自动发图 |
| `inspect_pixels` | 传 `session`、节点 ID `node` 和整数 `x`、`y`，返回中心格 RGBA 和网格 PNG。对比时对两条输入使用同一坐标 |

从 CLI 操作已有画布时，启动参数加 `--session-file live.local.json`，每次使用新的私有路径。该文件含临时访问地址，请勿分享。用另一个终端执行以下命令。将示例中的 1 换成上次读到的版本号。

```sh
node plugins/pix-opt/dist/cli.mjs canvas --session-file live.local.json
node plugins/pix-opt/dist/cli.mjs canvas --session-file live.local.json --revision 1 --ops ops.json
node plugins/pix-opt/dist/cli.mjs flows list --session-file live.local.json
```

`ops.json` 可以把新图片、精修和对比一次接好。图片使用绝对路径。还支持 move、connect、disconnect、detach、remove、tune、brief 和 select。用 `detach` 断开单个节点全部连线时会保留节点本身。

把下例的 `source` 换成画布上的输入节点 ID。`pixelize` 默认本地转换，`tune` 可调整像素化与整理参数。用 `brief` 为模型重画或像素化准备提示词、已配置的服务名和生成参数。指定服务后，用户在画布确认才会发送。将 `provider` 设为 `""` 可切回本地像素化。通过 MCP 的 `export_png` 传 `node` 可直接导出指定的像素化或模型重画结果。

```json
[
  {"op":"add","node":{"id":"sprite","kind":"pixelize","input":"source"}},
  {"op":"tune","id":"sprite","settings":{"width":307,"height":500,"maxColors":16}},
  {"op":"brief","id":"sprite","prompt":"保留三只眼睛和触须，统一粗细，去掉边缘杂色。"}
]
```

```json
[
  {"op":"add","node":{"id":"src","kind":"image","path":"D:/Art/robot.png"}},
  {"op":"add","node":{"id":"fine","kind":"tidy","input":"src","settings":{"name":"机甲精修","refine":true}}},
  {"op":"add","node":{"id":"check","kind":"compare","a":"src","b":"fine"}}
]
```

## 可选模型对比

点空白“模型重画”节点里的 **＋**，或从右上角 **设置 → 添加服务** 进入。选协议后，网络服务填写名称、基础地址或完整端点、可选密钥和模型 ID。可点“读取模型”向目标服务查询。支持 HTTPS 或本机 HTTP，地址不得含凭证、查询参数或片段。只添加信任的服务。保存配置不会发送图片。

工作台与 CLI 共用 [配置格式](plugins/pix-opt/config.example.toml)。自动保存间隔与模型服务写入 `~/.pixopt/config.toml`，其中 `api_key` 是**明文**。请勿提交或分享这个文件。旧版配置不再读取。

本机 CLI 直接沿用工具自身的登录和授权，模型 ID 可留空。工作台只能检测命令是否在 PATH 中。首次使用前请在终端完成相应工具的安装与授权，之后重启工作台。每次调用在独立临时目录内处理一张图。CLI 可以把图片和提示词发送给服务商，是否有出图权限及额度取决于账号和模型。

| 配置类型 | 请求和返回 |
| --- | --- |
| `openai` | [图像编辑格式](https://developers.openai.com/api/reference/resources/images/methods/edit/)，multipart 发送 image、prompt、model、n，读取 data[0].b64_json |
| `openrouter` | [OpenRouter Images](https://openrouter.ai/docs/guides/overview/multimodal/image-generation)，使用支持 input_references 的模型，读取 data[0].b64_json |
| `chat` | 支持图像输出的 Chat Completions 兼容接口，读取 choices[0].message.images[0].image_url.url 中的 base64 图片 |
| `gemini` | [Gemini generateContent](https://ai.google.dev/api/generate-content)，完整端点使用 `/models/{model}:generateContent`，通过 inlineData 交换图片 |
| `a1111` | [Stable Diffusion WebUI API](https://github.com/AUTOMATIC1111/stable-diffusion-webui/wiki/API)，启用 API 后向 /sdapi/v1/img2img 发送 init_images 和 denoising_strength，读取 images[0] |
| `codex-cli` | [Codex CLI](https://developers.openai.com/codex/noninteractive/) 通过 `codex exec --json --image` 附图，按本次会话 ID 取回图像工具生成的 PNG |
| `gemini-cli` | `gemini` 通过 [Nano Banana 扩展](https://github.com/gemini-cli-extensions/nanobanana) 的 `edit_image` 重画，需配置扩展的图像授权 |
| `gemini-api-cli` | [Gemini API CLI](https://github.com/google-gemini/gemini-api-cli) 运行 `gemini-api image`，使用该工具的配置或 `GEMINI_API_KEY`。选择 `gemini-nano-banana-3` 默认请求 1K 透明 PNG，可选 2K 和画幅比例。关闭自动续调。留空沿用本机默认模型 |
| `agy-acp` | [Antigravity CLI](https://antigravity.google/docs/ide/extensions/acp/) 通过 `agy acp --stdio` 建立会话，读取 ACP 返回的图像块或结果文件 |

选中“模型重画”或“像素化”后，在节点下方更换参考图、选择模型、编辑提示词。点生成参数可选 1–3 张，每张单独请求，失败即停止，最多保留 5 份不同结果。核对次数后再确认发送。服务只收到接入图片的重新编码副本、提示词与模型参数。模型重画会保留模型输出，需要比较时可连接“对比”节点。

“像素化”把模型原始回图保存在流程中，并在本地对齐网格、限色和描边。选“本地像素化”则直接处理接入的图片，不发送请求。大图默认按 307 × 500 成图，两边均不超过 512 格时沿用输入尺寸。按画幅等比缩放，空白区域透明。可直接导出，或接“像素整理”继续改色卡、逐格修正。更改成图宽高和限色、切换已有结果、重开流程都不需要再次调用模型。

生成参数按服务显示。[Nano Banana 3](https://ai.google.dev/gemini-api/docs/image-generation#native-alpha-transparency) 的 1K 或 2K 是模型回图规格，和最终像素画布尺寸分开。工作台解码上限为 8 百万像素、单图 16 MiB。OpenAI 图像编辑和 Stable Diffusion WebUI 提供预设尺寸。原有“更多 → 重画并整理”仍从上游图像重画，再套用当前尺寸和色卡。含新节点或生成参数的流程请用本次更新后的工作台打开。

重画失败时，选中节点可查看原因，已有结果会保留。重试需要再次确认发送。Codex CLI 的原始输出保留在 `$CODEX_HOME/generated_images/<会话 ID>/`，默认位于 `~/.codex` 下。若出图后连接中断，先检查该目录，避免重复消耗额度。

```sh
node plugins/pix-opt/dist/cli.mjs providers
node plugins/pix-opt/dist/cli.mjs compare robot.png --provider local-sd --prompt "Keep the silhouette and simplify shading" --allow-upload --out ./compare
```

只有在确认图片可以发送且接受服务商可能产生的费用后才使用 `--allow-upload`。服务不重试生成请求，不跟随重定向，不下载模型返回的外链。超时不保证上游停止计费。本地处理不产生额外图像 API 费用。Codex 对话及外部供应商另计。让 Codex 查看图片或输出报告时，遵循当前工作区的数据规则。

`PIX_OPT_OUTPUT` 可改写默认导出目录 `~/PixOpt/Exports`，`PIX_OPT_HOME` 可改写配置目录 `~/.pixopt`。类别预设存放在配置目录的 `presets` 中。团队可单独共享预设 JSON。

## 开发和验证

```sh
npm ci
npm test
```

源码位于 [src](src)，[构建脚本](scripts/build.mjs) 生成可分发的插件目录。修改后同时提交构建产物。测试覆盖像素规则、画布节点图、CLI、MCP 会话同步、回环服务、缩放、草稿保存以及五种网络接口与四种 CLI 的本地模拟。测试不消耗真实模型额度。

画布的交互方式参考了 [infinite-canvas](https://github.com/basketikun/infinite-canvas) 和 [ComfyUI](https://github.com/comfyanonymous/ComfyUI)，代码为本仓库自行编写。服务、地址、认证和模型选择控件改编自 [AI Selector](https://github.com/tombcato/ai-selector/tree/206f90fb4cdfff17b540d7c978921f4abb35796f/packages/react/src)，保留 [MIT 许可](plugins/pix-opt/licenses/ai-selector-MIT.txt)。网格和采样使用 [Xprite](https://www.npmjs.com/package/@xprite/pixelate)。另见 [第三方许可](plugins/pix-opt/THIRD_PARTY.txt)、[算法声明](plugins/pix-opt/NOTICE.md) 和 [字体许可](plugins/pix-opt/OFL.txt)。
