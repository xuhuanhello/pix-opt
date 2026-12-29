---
name: pix-opt-node-author
description: "Create, check, install and share Pix Opt custom nodes (我的节点、自定义节点、封装算法、存成团队模板). Use for reusable templates and Python node packages. Use pix-opt for ordinary image editing."
---

# Pix Opt 节点制作

以本 Skill 所在目录为起点，插件根目录在上两层。下文 CLI 指 `node <插件根目录>/dist/cli.mjs`。先用 `nodes list --json` 获取实际目录、已有 ID 与错误。也可以用 MCP 的 nodes 工具，action 选 list 或 check。

## 从用例选节点

- 一张图片复用模型、提示词、尺寸、整理规则或色卡时，复制 [本地模板](../../nodes/tidal-local/node.json) 或 [模型模板](../../nodes/tidal-eyes/node.json)。base 可以是 tidy、model、pixelize。model 只重画。pixelize 省略 protocol、params 和 prompt 时只在本地运行。
- 已有画布直接用「更多 → 存为我的节点」。连接本地工作台时可用 `nodes save --session-file FILE --revision N --node NODE --id ID --name NAME`。保留成员选定的风格。将特定角色描述改成适合复用的提示词，移除私人素材、坐标笔触、回图、密钥和服务地址。保留空色卡时每张图独立提色。
- 需要新像素算法时参考 [异色检查](../../nodes/cross-hue/run.py) 或 [局部采纳](../../nodes/adopt-region/run.py) 及同目录清单。原脚本只检查时保留检查模式，不擅自删点。先检查现有实现能否满足需求。

## 编写和验证

目录名与 node.json 的 id 一致。用 1–48 位小写字母、数字和短横线，以字母或数字开头。schema 为 1，version 形如 1.0.0。模型提示词用 prompt.md，色卡用 palette.hex，每行一个 #RRGGBB，描边和锁色共用 20 个名额。模型尺寸放 params，成图尺寸放 defaults 并指定 grid 为 size。

Python 节点包含 node.json 与 run.py。base 为 python，inputs 指定一或两张图片的显示名称，mask 为 true 时可刷选。fields 用 number、boolean、select，各含 key、label、default。数值另填 min 和 max，选项另填 choices。只使用可移植的单文件脚本。

脚本从标准输入读取 JSON。inputs 是临时 PNG 路径数组，params 是通过校验的参数，mask 可选，以透明度表示选区。result 为 image 时写入 output 路径。result 为 spots 时向标准输出写入 `{"spots":[{"x":5,"y":7,"label":"异色","size":2,"color":"#FF3311"}]}`。坐标从左上角 0 开始。诊断写入标准错误。

1. 在工作区制作目录。用 `nodes check DIR --json` 验证。模板在隔离流程通过 canvas 的 addTemplate 操作验证，比较本地成图尺寸与颜色上限。模型模板若允许本地预演，明确传 provider 为空字符串，说明没有验证生成效果。不得为了测试自动发图。
2. 第三方脚本先审阅，获得明确授权再执行。可用 `nodes run --id ID --input A.png --reference B.png --mask MASK.png --params params.json --allow-script --out DIR`。只传需要的参数。选区合成要逐格核对区外和透明轮廓，检查脚本用已知坐标验证。
3. 安装用 `nodes install DIR`，工作台「我的节点 → 刷新」。相同 ID 不覆盖，更新前保留旧目录。分享时只交付该目录，说明依赖、样图测试和限制。只有用户要求发布时才推送远程仓库。
