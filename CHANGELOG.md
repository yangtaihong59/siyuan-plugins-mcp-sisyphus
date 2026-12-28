# 更新日志

本文件记录项目的主要版本变更。

## v0.8.0 - 2026-12-28

- **在原文旁，和 AI 一起改稿。** 在思源桌面端划词写批注，按轮提交给已连接的 Agent。Agent 可逐条署名回复，也可按授权替换单个纯文本段落中的选中文字。跨段或带格式的选区支持只回复。
- **在原文核对每一处修改。** 点「对比」查看当轮增删，点「接受」结束讨论，或点「再改」继续追问。阅读进度可单独标出读后有改动的段落。批注、连线、对比和正文替换都能在「功能管理」中独立开关。
- **个人记忆默认关闭。** 在插件设置的「个人记忆」中选择笔记本并启用，即可在会话间读取常用偏好和最近的项目交接。按需在「工具设置 → 个人记忆」开启写入动作，待确认的记忆可在采纳前审核。
- CLI 同步提升至 v0.4.0，新增 `annotation` 和 `memory` 工具。安装新版 CLI 后，可从「个人记忆 → 自动提取与会话接续」复制 Claude Code 配置，用 `siyuan-sisyphus memory-hook` 在开场读取记忆，并按配置收集偏好或保存交接。
- 批注回复和意见修订通过思源事务在原位更新，避免整篇文档重载打断用户在其他段落输入。
- 修复 MCP Apps 总开关修改后无法保存的问题（[#76](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/issues/76)）。

## v0.7.2 - 2026-12-08

- `document` 新增 `export_single_html`：把一篇笔记的正文、图片、表格、公式和嵌入的本地交互网页导出为单个离线 HTML，保存到工作空间 `/temp/export`，站内与网页链接保留；CLI 对应 `document export-single-html`
- MCP 设置页新增 Antigravity、Claude Desktop、Gemini CLI、Qwen Code、VS Code (Copilot)、Windsurf、Trae、Cline、Roo Code、Zed 共 10 个客户端的配置预设，通用 JSON 预设注明适用的 Cursor 等客户端
- CLI 同步提升至 v0.3.1

## v0.7.1 - 2026-11-08

- 将 MCP HTTP 与 Kernel 会话的默认空闲超时从 30 分钟延长至 24 小时，减少长时间工作流和定时任务因空闲断连；感谢 [@lagunazeng](https://github.com/lagunazeng) 在 [#74](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/issues/74) 中反馈
- 设置新增“会话空闲超时（分钟）”，支持自定义时长及 0 关闭空闲过期；独立 HTTP 服务支持 `SIYUAN_MCP_SESSION_IDLE_MINUTES`，过期后的 404 与重新初始化语义保持不变
- 修复使用统计面板持续加载的问题

## v0.7.0 - 2026-10-29

- 严格写入预检新增写入影响预览：列出目标、变更摘要与风险标记（删除、跨笔记本、覆盖内容、不可逆等），可用 `--preview full` / `preview="full"` 查看完整前后文本；CLI 先显示预览再给提交命令
- 存在不可读笔记本时 `query_sql` 改为受限 SQL：只允许白名单表、按可读笔记本过滤结果，执行前做内核 canary 自检，不通过即拒绝（不再整体拒绝，也不会退回不受限执行）；`PRAGMA`、变更语句改报 `permission_denied`
- 读取结果返回 `ifMatch`，写入可带 `ifMatch` 校验目标未变；新增可选的“低风险一步写入”分级（默认关闭，在安全设置中开启）：新增类可免预检，覆盖类需带匹配的 `ifMatch`（CLI `--if-match`），危险与结构性动作仍须两步
- `document create` 新增批量 `docs`（最多 20 篇，首个失败即停并给出逐条回执），`document set_attr` 支持 `custom-*` 属性；新增 `av.rename`，`av create` 可直接命名
- `fs mv` 新增批量 `items:[{from,to}]`（最多 20 条，与 `from`/`to` 互斥，CLI `--items-json`）：先解析全部路径与权限并拒绝同批重复、链式/互换移动和已存在的目标，再按顺序移动，首个失败即停并给出 moved / failed / notApplied 逐条回执；仍需两步预检
- 批量能力更易发现：`av add_rows` 的 `rows`（一次建行并写入含日期的单元格）、`document rename` 的 `items`、`document move` 的多个 `fromIDs`/`fromPaths` 写进参数说明、帮助与示例；单条 rename / set_cells / mv、单行或无单元格的 add_rows 回执附一句 `batchHint`
- `av query` 新增可选 `includeColumns`（默认 true，false 时不返回 `columns`）；修复 `set_cells` 写主键列只写入 `text` 而界面仍显示旧值的问题：独立行主键改写为 block 值，绑定块行明确拒绝并提示改块内容；修复 `av remove_rows` / `remove_column` 提交成功后读回时仍按删除前做引用校验、误报 `readback_mismatch` 的问题
- 按多轮 AI 体验测试修复一批问题：替换或更新块时自定义属性丢失、写入后 SQL 索引滞后、内核明确拒绝归类为 `not_applied`、数据库预检引用校验与 ID 别名（keyID/columnID）、不含时间的日期显示等；CLI 同步提升至 v0.3.0
- 不兼容变化：`search_refs` 改为按 refs 表返回引用块并移除 `beforeLen`/`isSquareBrackets`/`isDatabase`/`reqId`，`flashcard get_cards` 以 `cardID` 为主，MCP 服务端 `upload_asset` 拒绝相对路径
- 不兼容变化（数据库读取）：`av query` 每个单元格统一为 `{ type, value, formatted }`（`structureVersion: 3`）——主键/文本为字符串，数字为 number 或 null，日期为毫秒时间戳或 `{start,end}`，单选/多选为选项名数组，关系为行 ID 数组，资源为路径数组；主键不再带内核 `created`/`updated`；`mode="primary_keys"` 同样返回规范 `rows` + `columns`，原生 `rows.values` 与 `resolvedRows` 移除；移除每次返回的 `migration` 说明
- 不兼容变化（预检回执）：截止时间只保留 `expiresAt`（顶层与 `preflight.expiresAt`），移除 `requestIdExpiresAt`、`leaseExpiresAt` 与 `ttlMs`；目标数只保留 `preflight.counts.targetCount`（原 `counts.guardTargetCount` 改名，即提交时复核状态的不同对象数），移除顶层 `targetCount`

## v0.6.13 - 2026-10-20

- 修复 DSH 不适配问题：客户端不支持表单确认时跳过弹框，保留权限与安全预检
- MCP 设置页新增 DSH 入口，支持生成 HTTP/HTTPS 与 stdio 的 Cordis YAML 配置

## v0.6.12 - 2026-10-19

- 修复数据库筛选默认颜色、混合筛选参数校验与载体识别，稳定安全预检、提交及无变更判断
- 修复跨笔记本同路径文档创建、模板新增与删除读回、引用范围查询，并保留链接目标完整映射
- 完善 SQL 权限说明、双语帮助与真实场景回归；CLI 包同步提升至 v0.2.13

## v0.6.11 - 2026-10-19

- 重构数据库 AV v2 入口：结构读取不再默认返回全部行，新增分页 `query`、显式 `create` 与组合 `update_view`；移除旧读取／视图配置 action 和顶层 `id` 别名，迁移方式见数据库文档
- 加强数据库创建的稳定 ID、持久化阶段回执和幂等重放；视图修改校验承载块与目标视图，并保护未请求修改的配置，异常或结果未知时保留可核对的状态
- 同步版本化配置迁移、双语帮助、场景 Skills 与回归验收，CLI 包同步提升至 v0.2.12；旧脚本需按 AV v2 文档调整调用

## v0.6.10 - 2026-10-08

- 借鉴 Notion MCP 的数据库操作指引与读取完整性说明：返回数据库 ID 用途、可直接调用的下一步参数，以及读取范围、完整程度和格式限制，减少 AI 猜测与误判
- 修复搜索分页二次截断导致的漏项、数据库主键结果解析与权限过滤后的分页；完善视图和分组续读，CLI 支持总数未知时继续翻页
- 统一预检、安全回执和数据库修改摘要的短哈希池，相同哈希复用短值，冲突时逐位加长，内部仍保留完整 SHA-256 校验；CLI 同步提升至 v0.2.11

## v0.6.9 - 2026-10-01

- 精简 MCP 全局说明、工具与重复参数描述，默认 14 个工具的静态提示载荷字符数减少约 61%；完整参数与排版说明按需提供，并明确路径、ID 和分页读取的使用边界
- 修复删除文档后索引滞后导致的读回误报，正确区分资源引用扫描失败与块不存在，避免误导后续操作
- API 审计统一读取固定版本源码，完善真实笔记本验收与双语文档；CLI 同步包含共享工具层优化与修复，版本提升至 v0.2.10

## v0.6.8 - 2026-09-30

- 新增可选的思源内核托管 MCP 端点，支持 Docker／远程宿主并统一严格写入协调；内核上传单文件上限为 10 MiB，其他预算与限制见内核端点文档
- CLI 新增 `instances` 命令，按工作区 Token 发现本机内核端口并更新 loopback profile；显式地址及远程地址保持原有选择
- 修复关闭文档快照与 Diff 时插件加载中断、HTTP 启动按钮不可用的问题
- 消除数据库筛选 Schema 的递归引用；区分危险操作的拒绝、取消与异常确认响应，避免将无效响应误报为用户取消
- 修正严格模式下反馈提交的调用提示，误传预检参数时保持零发送并说明后续调用方式；CLI 同步包含共享工具层修复，版本提升至 v0.2.9

- **感谢 [@atomlong](https://github.com/atomlong) 提交 [PR #66](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/66)**，将筛选树 Schema 与内核深度上限对齐
- **感谢 [@shado1111w](https://github.com/shado1111w) 提交 [PR #70](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/70)**，贡献内核托管端点、跨入口协调与文件传输桥接
- **感谢 [@yangmingyuan380](https://github.com/yangmingyuan380) 提交 [PR #71](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/71)**，贡献本机思源内核端口发现

## v0.6.7 - 2026-09-11

- 简化严格写入凭证：预检直接返回执行所需的 `expected*Hash` 和 4 位起步的服务端 `requestId`
- 统一 AV 入参为 `avID`，四个读取/渲染动作保留 `id` 弃用别名并拒绝冲突；修正列查询、默认创建开关和创建回读，保留单选等业务字段并逐格校验批量写入
- 创建文档前先校验路径参数，补齐无 Resources 客户端的排版帮助入口并修复 CLI `--topic`；同步双语文档与 Skills，CLI 包提升至 v0.2.8

## v0.6.6 - 2026-09-09

- 修复思源 3.8.3 在统计、宠物状态和写入账本更新时反复重载插件的问题，保持 HTTP MCP 进程、会话及写入租约稳定
- HTTP 服务运行时默认选择 HTTP/HTTPS，复制配置附近补充多工作空间端口说明，并保留用户手动选择
- stdio 连接配置固定使用 6806，避免重启后随机端口失效；明确其连接第一个启动的工作空间，API Token 须与目标工作空间一致

## v0.6.5 - 2026-09-09

- 连接配置与 HTTP MCP 启动使用当前思源工作区地址及配套凭据，修复多工作区误用 6806 和本机 HTTPS 证书导致的内核连接失败；已复制的客户端配置在工作区端口变化后需重新生成
- 修复数据库筛选的递归 Schema 引用，统一批量更新预检目标计数，将持久化行内属性纳入严格写入状态校验，并消除 AV 属性排列引起的误判
- 优化大文档读取的内存占用、大小上限与续读行为；补充真实思源回归验收脚本，CLI 包同步提升至 v0.2.7

## v0.6.4 - 2026-08-25

- 扩展 AV 严格写入能力，新增视图筛选、排序、分组、列布局、新建模板、双向关系、汇总及行复制，并修正真实内核渲染、关系单元格和写后读回语义
- 新增可审计 Markdown 快照、图片引用审计和受文档权限约束的 `file.read_image`，补充受限链接目标解析、扩展包生命周期诊断、远程分页与路径语义
- 统一 MCP/CLI 混合内容输出、action 清单、帮助、Skills、API 审计与安全约束；CLI 包同步提升至 v0.2.6
- **感谢 [@LoneFireBlossom](https://github.com/LoneFireBlossom) 提交 [PR #48](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/48)、[#50](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/50)、[#51](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/51)、[#52](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/52)、[#53](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/53)、[#54](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/54)、[#55](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/55) 与 [#56](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/56)**，贡献 CI 与 action 清单修正、严格写入边界、可审计快照和图片引用审计、扩展诊断、受限链接解析及 AV 高级配置能力
- **感谢 [@ray24777](https://github.com/ray24777) 提交 [PR #57](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/57)**，修正 `av.render` 对真实内核行、单元格、分组与分页语义的处理
- **感谢 [@adminclaw](https://github.com/adminclaw) 提交 [PR #58](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/58)**，消除 `fs` 与 `document` 工具的路径语义歧义

## v0.6.3 - 2026-08-13

- 新增 `search(action="semantic")`，复用思源原生嵌入索引，并在设置页提供模型配置、连接测试、索引进度、重建与失败重试
- 新增 `document.reorder` 与 `fs.reorder`，支持按同级文档完整顺序安全调整文件树排序
- 修复 Vite 打包导致 stdio transport 不可用的问题；补充导入迁移、视觉资源与系统安全 Skills
- **感谢 [@adminclaw](https://github.com/adminclaw) 提交 [PR #47](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/47)**，贡献 stdio transport 打包修复
- **感谢 [@LoneFireBlossom](https://github.com/LoneFireBlossom) 提交 [PR #49](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/49)**，贡献安全操作、扩展生命周期、导入迁移与视觉资源 Skills 指引
- CLI 包同步提升至 v0.2.5

## v0.6.1 - 2026-08-12

- 为内置变更型 action 增加严格安全写入：以 4 位起步的临时预检租约解析完整 SHA-256，并结合 UUIDv7 请求幂等、串行协调与写后读回，拒绝过期状态和重复执行
- 在“设置与调试”中加入默认开启的严格写入开关；不创建思源仓库快照，并补齐 HTTP、stdio、CLI 与真实测试笔记本的全 action 验收
- 修正时间线回退预检与 MCP App 内联预览资源，CLI 包同步提升至 v0.2.4

## v0.6.0 - 2026-08-09

- 升级至 MCP TypeScript SDK v2，支持 MCP 2026-07-28 无状态 HTTP 与新旧 stdio 协议自动协商，同时保留 2025 代 HTTP 会话兼容
- 接入 SEP-2640 Skills-over-MCP，默认通过 HTTP 与 stdio 发布全部工作流 Skill，提供五个工作流 bundle 与 Codex agent plugin，并保留稳定的 Resource 与 Prompt 回退路径
- 补充协议级 elicitation 危险操作确认、Tool 结构化输出和元数据，完善设置开关、双语文档与回归测试
- 新增闪卡复习、文档时间线与猫猫商店 MCP Apps，用专用启动 Tool 和模型不可见的 App action 隔离 AI 与人工交互权限
- 固定闪卡候选快照并按笔记本权限补全题面与答案，优化时间线 Diff 二次确认与猫猫购买反馈
- 重构本地分析面板为 52 周活动热力图、调用来源环形图和 Token 对比图，并优化猫猫外观设置、待机动画、抚摸与拖拽反馈
- CLI 官方 MCP 桥接同步升级协议自动协商能力，CLI 包提升至 v0.2.3

## v0.5.2 - 2026-08-05

- 将文档时间线完整开放为 `timeline` 聚合工具，MCP 与 CLI 均可创建、列出、比较和删除节点，并执行整篇或块级回退
- 强化 diff 能力：按块解析新增、删除、修改与未变更内容，提供行数统计、分页结果和可回退性判断，使用新鲜 `changeKey` 防止基于过期差异误操作
- **感谢 [@xyx2233](https://github.com/xyx2233) 提交 [PR #45](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/45)**，为文档级时间线节点与本次 diff 强化提供基础
- 完善高风险 action 权限、帮助提示、官方 Skill、双语文档与测试覆盖；CLI 包同步提升至 v0.2.2

## v0.5.1 - 2026-07-28

- 隔离思源官方 MCP 扩展链路：仅在需要扩展 Tool 时惰性连接，连接失败时完整降级，不再影响 Sisyphus 自带工具、CLI 与外层 MCP Server 启动
- 在设置页新增 MCP 与 CLI 配置 Prompt 一键复制，引导 AI 安全合并连接配置并完成只读验证；更新日志升级为默认仅展示最新版本、可展开滚动查看历史的时间轴
- 同步完善双语文案与测试覆盖；CLI 包提升至 v0.2.1

## v0.5.0 - 2026-07-28

- 正式接入思源官方 MCP 插件生态，新增 `extension` 聚合工具，可动态发现、筛选并调用其他插件注册的 Tool，同时保持原有工作流兼容
- 支持按需桥接思源原生 MCP Tool，默认关闭高权限入口，并在设置页补充来源、Schema 体积与风险提示
- 同步完善 CLI、双语文档、场景说明与测试覆盖；CLI 包提升至 v0.2.0

## v0.4.15 - 2026-07-23

- 统一 `document` 与 `fs` 长文档读取的完整显示块分页，补强块边界、参数别名、token 估算和精简响应，避免分页截断结构化内容
- 新增文件树笔记本权限徽标与快捷切换，并全面优化设置页导航、响应式卡片、权限状态、工具风险标签和猫猫实时预览
- 同步刷新中英文帮助、场景 Skill 与测试覆盖；CLI 包提升至 v0.1.18，插件和 CLI 共享一致的分页行为

## v0.4.14 - 2026-07-16

- 新增面向浏览、编辑、搜索、数据库、导出等场景的 MCP Skill 资源与 Prompt，让 Agent 可按任务发现并加载工作流和安全指南
- CLI Skill 命令支持 `cli`、`mcp`、`all` 套件选择，并统一生成、校验和打包两套 Skill；CLI 包同步提升至 v0.1.17
- 修复时间线 Dock、搜索 Schema 与猫猫冷启动状态恢复问题，猫猫在新安装或无有效配置时默认不显示

## v0.4.13 - 2026-07-04

- 新增 MCP HTTP 绑定地址选择，可在仅本机访问与所有 IPv4 网卡监听之间切换，远程和局域网部署配置更明确
- **感谢 [@Ciciy-l](https://github.com/Ciciy-l) 提交 [PR #43](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/43)**，贡献 MCP HTTP 绑定地址选择能力
- 收起关闭笔记本权限列表，优化设置面板的权限配置与浏览体验
- 优化错误码统计与文件图标展示，并补充绑定地址、配置同步和统计相关测试覆盖
- CLI 包同步提升至 v0.1.16，短命令别名由 `siyuan` 改为 `sisyphus`，避免与思源官方 CLI 冲突

## v0.4.12 - 2026-06-22

- 强化 `fs`、文档、块级替换与模板相关操作，提升 AI 通过人类可读路径安全读写笔记的稳定性
- 完善系统更新日志、同步触发、参数别名、响应摘要与帮助资源，统一 MCP 与 CLI 的调用体验
- 补齐新增 action 的中英文设置面板文案，并增加 i18n 覆盖测试，避免漏翻译进入发布包
- 补齐 live smoke 发布验证链路，CLI 包同步提升至 v0.1.15

## v0.4.11 - 2026-06-03

- 在中英文 README 中新增赞助致谢，感谢近期赞赏支持者
- 插件版本提升至 v0.4.11，CLI 包保持 v0.1.14

## v0.4.10 - 2026-06-03

- 新增文档时间树启用开关，关闭后会移除 Dock、命令与编辑器监听
- 修复设置面板 checkbox 状态同步，避免开关保存后显示不一致
- 优化调试、遥测与猫猫设置项的响应式刷新和保存流程

## v0.4.9 - 2026-05-24

- 为不会自动注入 MCP `server.instructions` 的 Agent 提供兜底提示词，降低首次连接时缺少工具使用约定的风险
- 补强虚拟 `/AGENTS.md` 与用户规则的初始化提示，让 Agent 更容易发现工作区记忆入口
- CLI 包同步提升至 v0.1.14

## v0.4.8 - 2026-05-24

- 猫猫显示支持自定义配色，用户可在设置页调整猫猫外观，让 MCP 操作提示更贴合个人主题
- 新增反馈工具与设置页手动反馈入口，AI Agent 可主动提交问题反馈，用户也可直接发送使用体验与建议
- 新增虚拟 `/AGENTS.md` Agent 记忆入口，便于将工作区约定注入 MCP 初始化提示；CLI 包同步提升至 v0.1.13

## v0.4.7 - 2026-05-20

- 优化文档时间线 diff 视口联动，历史版本切换与块级定位时滚动体验更稳定
- 延迟注册并规范化文档时间线停靠栏入口，降低冷启动与布局未就绪场景下的入口丢失风险
- **感谢 [@alone-tree](https://github.com/alone-tree) 提交 [PR #33](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/33)**，优化思源 API 超时处理
- 补充赞赏支持入口与相关展示信息，方便用户在 README 与插件元数据中找到支持方式

## v0.4.6 - 2026-05-17

- 修复思源冷启动后文档时间线 dock 按钮未显示的问题，确保布局就绪后自动注册入口
- 修正文档时间线顶部快照计数，改为显示当前文档相关的时间线节点数量
- 优化 diff 顶栏层级，避免块级回退按钮滚动时遮挡历史版本/当前状态栏

## v0.4.3 - 2026-05-16

- 优化 MCP/HTTP 连接稳定性与错误提示，降低远程调用和客户端断连场景下的失败噪声
- 修复 `file.extract_doc` 解析图片资源路径时误包含标题文本的问题，提升文档资源导出准确性
- **感谢 [@alone-tree](https://github.com/alone-tree) 提交 [PR #25](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/25) 与 [PR #26](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/26)**，贡献连接稳定性和附件路径解析修复
- 改进设置面板主题兼容与 CLI skills 安装引导，CLI 包同步提升至 v0.1.12

## v0.4.2 - 2026-05-15

- 优化文档时间线 diff 展示：支持统一/并排双模式对比、diff 缩略图导航、隐藏未变更块的上下文折叠、新增/删除行统计
- 改进块级差异算法：精确限制代码块 raw DOM 回退场景，补充列表类型支持
- 完善时间线交互细节：智能初始版本选中、国际化文案与测试覆盖

## v0.4.1 - 2026-05-15

- 修复文档时间线回退时代码块 payload 处理异常的问题
- 重构 Skill 体系：将原有 skill 拆分为浏览阅读、创建编辑、数据库、文件导出、搜索查询、系统 CLI、标签闪卡等 7 个独立 skill，降低 Agent 上下文占用
- 补充 block-diff 与工具配置同步的单元测试覆盖

## v0.4.0 - 2026-05-14

- 新增 **文档时间线（Document Timeline）**：基于思源快照为单篇文档提供版本控制，支持创建节点、左右对比差异、块级回退与整篇回退，配套侧边栏与顶部栏入口
- 新增 `file(action="extract_doc")`：将文档和所有引用资源导出到自包含的未压缩文件夹，AI 工具可直接读取附件内容
- **感谢 [@alone-tree](https://github.com/alone-tree) 提交 [PR #21](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/21)**，贡献 `extract_doc` 文档与附件导出能力
- 重构工具设置面板：默认折叠为手风琴样式，扁平化设计；权限管理独立为单独面板，提升大工具列表下的浏览效率
- 补充 extract_doc、block-diff、timeline 与工具配置同步的单元测试覆盖

## v0.3.8 - 2026-05-06

- 精简 MCP 响应输出，移除冗余字段降低上下文占用
- 块级精确 replace：支持在指定块范围内精准替换内容
- 优化设置面板统计页面，新增 Debug 面板便于排查问题
- CLI 支持 action 别名与位置参数，`fs` 工具命令更符合直觉
- 修正 av、flashcard、document 等工具的 help 文案与参数校验
- CLI 包同步提升至 v0.1.8

## v0.3.7 - 2026-05-06

- 新增 `fs` 类文件系统文档操作工具：支持通过人类可读路径进行 ls、tree、read、write、replace、rm、mv、search 操作，让 AI 像直接编辑 Markdown 文件一样读写笔记，屏蔽思源块、文档树与 ID 结构的复杂性
- 工具内部目录重构：将共享基础设施统一归拢到 `tools/internal/`，新增 `helpers/` 子目录存放跨工具辅助函数
- 新增国际化（i18n）基础支持：前端设置面板与提示文案支持中英双语切换
- CLI 包同步提升至 v0.1.7

## v0.3.6 - 2026-04-29

- Cherry Studio MCP 配置预设更新为 `streamableHttp` 格式，与 Cherry Studio 最新 MCP 客户端规范对齐
- HTTP Server 设置面板 `Cherry Studio` 预设从文本行表单字段改为标准 `mcpServers` JSON 输出
- 配套更新中英文 README 与部署文档中的 Cherry Studio 配置示例

## v0.3.5 - 2026-04-27

- AV 工具对齐思源"复制为镜像"实现：`duplicate` 通过复制 AV 定义、spun AV block DOM 与 transaction 插入生成镜像数据库块，空 AV 与有行 AV 均可复制
- `av.render(createIfNotExist=true)` 改为同样的安全物化路径，避免前端收到不完整数据库块 DOM 后触发 `innerHTML` 空引用错误
- AV 写操作对齐思源前端 transaction 流程：`add_rows`、`remove_rows`、`add_column`、`remove_column`、`set_cells` 改用 `insertAttrViewBlock` / `removeAttrViewBlock` / `addAttrViewCol` / `removeAttrViewCol` / `updateAttrViewCell`，并补充数据库块 `updated` 更新
- AV 权限与上下文解析增强：空 AV 可从行绑定块、镜像数据库块或 blocks 表中的 AV 块记录自动解析 owning database block；`blockID` 保留为精确上下文与兜底参数
- 移除 AV 上下文解析中的通用 `getDocInfo(avID)` 回退，减少思源内核 `blockinfo.go:61 load tree by root id ... failed` 噪声日志
- Document 工具 `lookup` 智能容错：当 `path` 参数传入人类可读路径而非存储路径时，自动按 `hpath` 解释并返回兼容提示
- HTTP Server 设置面板预设文案规范化，stdio 配置生成包含 `type` 字段
- Flashcard `list_cards` 支持 `reviewedCards` 透传；`create_card` 简化实现，依赖思源 `addRiffCards` 自动处理卡组绑定
- Block / Document 属性写入统一走 `transaction API`，与思源前端行为一致
- 聚合工具变体定义全面改用 Zod 自动生成 JSON Schema，消除手动维护的重复代码
- 新增 action-contract、notebook、system、tag 单元测试；HTTP 面板增加 7 个 MCP 客户端配置预设

## v0.3.4 - 2026-04-26

- AV 工具 `add_rows` 支持通过 `primaryKeyTexts` 直接添加 detached 游离行，无需绑定现有内容块；`batch_set_cells` 修复 cell value 构建方式，确保批量写入正确生效
- Search 工具 `query_sql` 的只读校验全面升级，新增完整 SQL 词法分析器，能正确穿透注释、字符串字面量、WITH RECURSIVE / MATERIALIZED CTE 等复杂语法，彻底阻断 mutation 注入
- Flashcard 工具 `review_card` 的 `reviewedCards` schema 收紧为带 `cardID` 必填字段的结构体，与思源内核读取行为一致
- MCP Server 配置缓存 TTL 从 30s 降至 1s，降低设置面板修改后的生效延迟
- CLI 包版本同步提升至 v0.1.5，文档与单元测试同步刷新

## v0.3.3 - 2026-04-21

- 修复并强化 AV（数据库块）的权限校验与 materialization 流程：写操作支持传入 `blockID` 做精确数据库块归属验证；新建 AV 后增加 mirror registration 轮询确认，避免后续写入因块未注册而失败
- CLI 新增 `config` 命令，支持多 profile 管理（`list`/`get`/`set`/`use`），便于在多思源实例间快速切换
- CLI 支持交互式分页浏览，分页结果可在终端内通过 Enter/n/p/q 直接翻页，脚本场景仍可通过 `--page` / `--page-size` / `--json` 精确控制
- MCP 新增 token 消耗洞察：每次调用记录 request/response 的近似 token，分析面板展示 CLI 与 MCP 的 token 成本对比，帮助用户按场景选择连接方式
- 服务端指令拆分为独立 `server-instructions.ts`，降低 server.ts 复杂度
- 文档站点结构重组，VitePress 导航拆分为 getting-started、reference、architecture、development 四大板块，中英文同步更新
- HTTP Server 设置面板体验优化，配置提示与交互细节改进
- 补充 CLI config、dispatch、render、args 及 AV、token-usage、analytics 等模块的单元测试覆盖

## v0.3.2 - 2026-04-20

- 修复设置面板加载时因跨 chunk 模块解析失败导致的配置初始化异常
- 将 tool-config 与 telemetry-config 内联至 setting 目录，避免 re-export 依赖在插件环境中的加载问题
- 同步调整配置一致性测试，确保 setting 与 mcp 两侧行为对齐

## v0.3.1 - 2026-04-20

- CLI 调用链路接入完整 tool lifecycle，analytics 与 telemetry 事件同步持久化，猫猫挣米与调用统计在终端场景下即时生效
- 分析面板「传输方式」升级为「调用来源」，新增 CLI 分类并与 stdio / http 并列展示，国际化文案同步刷新
- 移除 cli 包对 siyuan-sisyphus 的循环依赖，避免本地安装时的版本冲突
- 配套更新文档结构、帮助资源与单元测试覆盖

## v0.3.0 - 2026-04-18

- CLI 工具 `siyuan-sisyphus` 预览版上线，发布至 npm，支持通过命令行直接调用全部 10 个聚合工具的 115+ action
- 支持 `init` 交互式配置、`list` / `help` 命令查询工具与 action，以及全局 `--json` / `--debug` / `--config` / `--url` / `--token` 等 flag
- 支持 kebab / camel / snake 混用 flag 命名、`--<key>-json` 侧车参数传入复杂对象与数组，以及通过 `jq` 管道处理 JSON 输出
- 双语文档同步更新，在 README 开篇新增 CLI 简介与快速示例，插件介绍文案同步扩展为「插件 + CLI」双重定位

## v0.2.11 - 2026-04-18

- 修复并补全 AV（数据库块）创建能力：`av(action="render_attribute_view")` 新增 `createIfNotExist=true` 参数，支持在指定文档中创建新的数据库块，解决此前无法通过 MCP 新建数据库的问题
- 配套更新权限校验逻辑、错误翻译规则、帮助文案、API 文档与单元测试覆盖

## v0.2.10 - 2026-04-16

- 引入 `defineTool` 工厂统一所有聚合 tool 的定义模式，拆分设置面板为 HttpServer / Puppy / Telemetry / ToolCategories / UserRules 五大子面板，并新增遥测与分析模块，支持调用统计、错误率与耗时分布洞察
- 补全 `flashcard` 工具的 `create_card` action，支持将已有块完整转为闪卡（自动写 `custom-riff-decks` 并完成 riff 注册），action 总数扩展至 115
- 同步更新双语文档、帮助资源、国际化文案与测试覆盖

## v0.2.9 - 2026-04-14

- 合并成对 action 为单一动作：notebook 的 `open`/`close` 合并为 `set_open_state`、document 的 `set_cover`/`clear_cover` 合并为 `set_cover`、block 的 `fold`/`unfold` 合并为 `set_fold_state`、file 的 `get_doc_assets`/`get_doc_image_assets` 合并为 `get_doc_assets`，通过布尔或枚举参数控制行为，减少工具数量并提升调用一致性
- 优化 AV 搜索返回结构，补充 searchScope 与空结果 warning 提示，改善 AI 对搜索范围的感知
- 同步更新 API 映射文档、双语文档与单元测试覆盖

## v0.2.8 - 2026-04-14

- 增强 search 聚合工具：支持类型短码自动展开、sortBy 别名、parentId 与 hasTags 过滤，并优化搜索结果瘦身（字段裁剪、内容截断、excerpt 提取），显著降低 AI 消费时的 token 占用
- 修复闪卡（flashcard）工具在 add_card / remove_card 时的状态校验与重试逻辑，解决文档块误加入卡组和 get_cards 返回未解析内容的问题
- 补充 search 与 flashcard 的单元测试覆盖，提升相关模块稳定性

## v0.2.7 - 2026-04-13

- 新增完整的 API 接口映射文档（API_COMPLETE_MAPPING.md），提供全量 90+ 个 action 的详细说明
- 补强 block、document、file、search、av 等聚合 tool 的 action 支持，提升工具覆盖度
- 引入 normalize 模块统一参数处理逻辑，增强请求健壮性
- 重构文档目录结构，迁移至 VitePress 站点（docs/），改善文档浏览体验
- 补充单元测试和冒烟测试覆盖，新增 normalize、av、block、file 等测试套件

## v0.2.6 - 2026-04-12

- 调整 MCP 工具配置加载策略，统一以思源 API 中的 `/data/storage/petal/siyuan-plugins-mcp-sisyphus/mcpToolsConfig` 作为唯一优先真相源；无论是插件模式还是 standalone 模式，都会先尝试通过 `SIYUAN_API_URL` / `SIYUAN_TOKEN` 读取同一份配置
- 移除 standalone 模式下默认从本地文件系统探测 `mcpToolsConfig` 的行为，不再依赖 `SIYUAN_DATA_DIR`、`~/SiYuan/...`、`~/.siyuan/...` 或 Windows `APPDATA` 等本机路径猜测，避免本地 MCP 进程误读另一份工作区配置
- 取消 `SIYUAN_MCP_TOOLS` 在服务端工具配置加载链路中的隐式覆盖作用；当 API 配置缺失、为空或内容无效时，直接回退到内置默认工具配置，减少多来源配置叠加带来的歧义
- 修正 standalone / Docker / 远端部署场景下的配置一致性问题：当 `mcp-server.cjs` 运行在独立 Node 进程或容器中，并通过网络连接远端 SiYuan 时，`listTools`、服务端 instructions 与实际工具调用将基于同一份远端插件配置，不再出现“API 指向远端、配置却来自本地磁盘”的错配
- 保留 `isPluginMode()` 对 UI 刷新等插件上下文相关能力的区分，仅将“工具配置读取”从运行模式判断中解耦；standalone 仍可正常使用 API 驱动的 MCP 能力，而插件专属的界面刷新逻辑继续只在插件模式下执行
- 补充并更新集成测试，覆盖以下关键场景：standalone 模式依然通过 API 读取工具配置、API 返回无效 JSON 时回退默认配置、`SIYUAN_MCP_TOOLS` 不再影响工具列表，以及 HTTP 并发访问下配置读取行为保持稳定

## v0.2.5 - 2026-04-11

- 新增独立模式（standalone mode）支持，优化 schema 定义与兼容性
- **感谢 [@JRbemt](https://github.com/JRbemt) 提交 [PR #10](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/10)**，贡献 standalone 模式与 schema 修复

## v0.2.4 - 2026-04-10

- 移除插件内置的数据仓库快照管理侧边栏与相关 repo API 封装；该能力与思源官方快照工具重复，后续请使用「主菜单 → 数据历史 → 数据快照」

## v0.2.3 - 2026-04-10

- 扩展插件运行平台支持，新增 docker 后端与 browser-desktop、desktop-window 前端
- 提升插件在多环境下的兼容性

## v0.2.2 - 2026-04-10

- 为数据仓库快照管理新增独立侧边栏 UI，支持可视化创建快照、查看历史、对比差异与一键回滚
- 优化快照标签置顶与列表刷新交互，提升数据管理操作便捷性

## v0.2.1 - 2026-04-09

- 新增**数据仓库快照管理**功能，提供完整的快照列表、创建、对比、回滚能力，支持标签置顶标记与侧边栏 UI 操作
- 补强 HTTP 传输层并发安全性，修复多客户端同时连接时的竞态问题
- 补充 HTTP 并发场景集成测试，提升传输层稳定性

## v0.2.0 - 2026-04-09

- 新增 **HTTP Streamable 远程传输模式**，`mcp-server.cjs` 支持通过 `--http` 或 `SIYUAN_MCP_TRANSPORT=http` 启动 HTTP 服务，多个 MCP 客户端可同时连接同一台思源（Stateful 会话，每会话独立 Server 实例），解决 WSL/远程 agent 难以走 stdio 的痛点
- 在插件设置面板新增「🌐 HTTP Server」分区，支持一键启停、随思源自动启动、Bearer Token 鉴权、客户端配置片段（直连 HTTP 与 mcp-remote 桥接两种）一键复制
- 内置安全防护：默认绑定 `127.0.0.1`，绑定到非回环地址且未开启鉴权时显示警告；token 自动随机生成，可一键重置
- 配套环境变量：`SIYUAN_MCP_TRANSPORT`、`SIYUAN_MCP_HOST`、`SIYUAN_MCP_PORT`（默认 36806）、`SIYUAN_MCP_TOKEN`、`SIYUAN_MCP_PATH`（默认 `/mcp`）

## v0.1.17 - 2026-04-09

- 新增 `flashcard` 聚合 tool，支持闪卡复习、卡组管理、卡片增删等 7 个 action，完善思源记忆卡片能力
- 重构双语文档，新增快速入门指南与 MCP 概念说明，降低新用户上手门槛
- 同步更新预览图、国际化文案与测试覆盖，工具总数扩展至 10 个聚合 tool

## v0.1.16 - 2026-04-07

- 新增 UI 自动刷新机制，在文档、块、笔记本等变更操作后自动触发界面同步，减少手动刷新
- 优化数据库块（AV）的行/单元格操作语义，改进写入链路的 ID 处理与返回值提示
- 同步补充调试脚本与回归测试，提升问题定位效率

## v0.1.15 - 2026-04-07

- 修正 `av` 行/单元格 ID 语义，明确区分源块 ID、行 item ID 与 value ID，并让 `add_rows`、`set_cell`、`batch_set_cells` 在写链路里返回或提示可写 `rowID`
- 补齐 `av` 对 `mAsset`、`lineNumber` 等字段类型的支持，优化数据库块复制后的插入与可读性校验，减少真实数据库操作时的歧义
- 同步补充 `mascot` 挣米规则、回归测试手册与双语文档说明，刷新 AV / mascot 相关测试覆盖

## v0.1.14 - 2026-04-05

- 新增 `siyuan://help/ai-layout-guide` 帮助资源，并在 tool overview 与服务端系统提示中补充 SiYuan 布局决策规则，帮助 AI 更稳定地区分标题、callout、超级块、可渲染代码块、嵌入与数据库块
- 强化标签、书签、闪卡等语义说明，明确分层标签写法、书签应走块属性，以及布局选择与复习标记是两类不同能力，减少内容生成时的误判
- 同步刷新技能说明与冒烟测试，校验默认 8 个聚合 tool、AI 布局帮助资源和关键提示文案，降低后续回归成本

## v0.1.13 - 2026-04-04

- 移除对 `getApiToken` 的错误依赖，统一兼容“有 token 则带鉴权、无 token 则按无鉴权模式访问”的思源 API 请求方式
- 修复 `SIYUAN_API_URL` 末尾带 `/` 时拼接出 `//api/...` 路径的问题，解决部分请求返回空响应并触发 JSON 解析报错的情况
- 同步精简服务端启动逻辑、删除未使用的 token helper，并补齐集成测试与双语文档说明，明确“开启 API 鉴权时必须配置 token”

## v0.1.12 - 2026-04-04

- 新增 `mascot` 聚合 tool，并加入余额查询、商店浏览与购买能力，让 MCP 交互多了一层轻量陪伴反馈
- 修复思源 API 地址与鉴权读取流程，优先支持 `SIYUAN_API_URL` / `SIYUAN_TOKEN` 环境变量，改善 Docker 等部署场景下的可用性
- **感谢 [@Jasaxion](https://github.com/Jasaxion) 提交 [PR #6](https://github.com/yangtaihong59/siyuan-plugins-mcp-sisyphus/pull/6)**，贡献 API 地址、Token 鉴权与 Docker 兼容修复
- 同步更新双语文档、技能说明、设置项文案与回归测试，补齐第 8 个聚合 tool 的说明与发布信息

## v0.1.11 - 2026-04-03

- 新增 `document` 的 `set_cover` / `clear_cover` 语义化能力，支持更顺手地设置与清空文档头图
- 将 `file(action="upload_asset")` 调整为本地文件路径上传，并补充大文件阈值确认流程，提升本地文件读写安全性
- 同步完善工具说明、设置页文案、接口映射与回归测试，减少 MCP 客户端接入歧义

## v0.1.10 - 2026-04-03

- 优化聚合 tool 的行为一致性，补齐参数语义、返回结构与边界场景处理
- 强化权限校验、路径规范化与帮助信息展示，提升 MCP 集成稳定性
- 同步更新双语文档、接口说明与测试用例，降低接入和回归成本

## v0.1.9 - 2026-04-03

- 升级笔记本 MCP 权限模型为 `none` / `r` / `rw` / `rwd`，并同步更新配置界面、帮助文档与多语言文案
- 强化 `document` / `block` / `file` 相关行为，包括更明确的 move 语义、结构化返回结果与资源导出路径规范化
- 补充 MCP 服务端说明、资源描述、接口映射与集成/单元/联调测试覆盖

## v0.1.8 - 2026-04-02

- 新增笔记本与文档 emoji 图标设置能力
- 对外 MCP 工具面恢复为 7 个聚合 tool（`notebook`、`document`、`block`、`file`、`search`、`tag`、`system`）

## v0.1.7 - 2026-04-02

- 新增笔记本与文档 emoji 图标设置能力
- 补充 `search` 聚合 tool，支持全文搜索、SQL 查询、标签搜索、反向链接与反向提及

## v0.1.5 - 2026-04-02

- 对外 MCP 工具面收敛为 4 个聚合 tool（`notebook`、`document`、`block`、`file`）
- 新增笔记本级权限守卫
- 对高危 action 增加执行前明确确认约束
- 新增按笔记本/文档查询直属子树的 action

## v0.1.4 - 2026-02-26

- 首次安装时自动生成 MCP 配置文件

## v0.1.3 - 2026-02-22

- 删除无关 dock/debug/menu 配置项，减少干扰

## v0.1.2 - 2026-02-21

- 合并 MCP 工具配置入口
- 增加配置读取双路径回退机制

## v0.1.1 - 2026-02-21

- MCP 配置路径调整为 `siyuan-plugins-mcp-sisyphus`
- 文档补充报错说明

## v0.1.0 - 2026-02-20

- 更新插件图标与预览图资源
